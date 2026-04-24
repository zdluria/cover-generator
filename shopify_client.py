"""
Shopify Storefront API client for product search and media selection.
Uses the Storefront GraphQL API (public, read-only product access).
"""

import os
import requests


class ShopifyClient:
    """Shopify Storefront API client using GraphQL."""

    API_VERSION = "2024-01"

    def __init__(self, store_domain=None, storefront_token=None):
        self.store_domain = (
            store_domain
            or os.environ.get("SHOPIFY_STORE_DOMAIN", "")
        )
        self.storefront_token = (
            storefront_token
            or os.environ.get("SHOPIFY_STOREFRONT_ACCESS_TOKEN", "")
        )
        self._configured = bool(self.store_domain and self.storefront_token)

    @property
    def configured(self):
        return self._configured

    @property
    def graphql_url(self):
        domain = self.store_domain.rstrip("/")
        if not domain.startswith("http"):
            domain = f"https://{domain}"
        return f"{domain}/api/{self.API_VERSION}/graphql.json"

    @property
    def headers(self):
        return {
            "X-Shopify-Storefront-Access-Token": self.storefront_token,
            "Content-Type": "application/json",
        }

    def _query(self, query, variables=None):
        """Execute a GraphQL query."""
        if not self._configured:
            return {"error": "Shopify not configured"}
        try:
            payload = {"query": query}
            if variables:
                payload["variables"] = variables
            resp = requests.post(
                self.graphql_url,
                json=payload,
                headers=self.headers,
                timeout=15,
            )
            resp.raise_for_status()
            data = resp.json()
            if "errors" in data:
                return {"error": data["errors"][0].get("message", str(data["errors"]))}
            return data.get("data", {})
        except requests.RequestException as e:
            return {"error": str(e)}

    def search_products(self, query="", limit=20):
        """Search products by title. Returns simplified product list."""
        gql = """
        query ($query: String, $first: Int!) {
          products(first: $first, query: $query) {
            edges {
              node {
                id
                title
                description
                images(first: 10) {
                  edges {
                    node {
                      url
                      altText
                      width
                      height
                    }
                  }
                }
              }
            }
          }
        }
        """
        variables = {"first": min(limit, 50), "query": query or ""}
        result = self._query(gql, variables)

        if "error" in result:
            return result

        products = result.get("products", {}).get("edges", [])
        return [
            {
                "id": p["node"]["id"],
                "title": p["node"]["title"],
                "description": (p["node"].get("description") or "")[:200],
                "images": [
                    {
                        "url": img["node"]["url"],
                        "alt": img["node"].get("altText") or "",
                        "width": img["node"].get("width"),
                        "height": img["node"].get("height"),
                    }
                    for img in p["node"].get("images", {}).get("edges", [])
                ],
            }
            for p in products
        ]

    def get_product_images(self, product_id):
        """Get all images for a product by its GID."""
        gql = """
        query ($id: ID!) {
          product(id: $id) {
            title
            images(first: 50) {
              edges {
                node {
                  url
                  altText
                  width
                  height
                }
              }
            }
          }
        }
        """
        result = self._query(gql, {"id": product_id})
        if "error" in result:
            return result

        product = result.get("product", {})
        return [
            {
                "url": img["node"]["url"],
                "alt": img["node"].get("altText") or "",
                "width": img["node"].get("width"),
                "height": img["node"].get("height"),
            }
            for img in product.get("images", {}).get("edges", [])
        ]

    def download_image(self, image_url, save_dir, max_width=3000):
        """Download an image from Shopify CDN to local directory.
        Optionally request a resized version via Shopify's image API."""
        try:
            # Shopify CDN supports on-the-fly resizing
            # Append _3000x to get a high-res version
            download_url = image_url
            if max_width and "cdn.shopify.com" in image_url:
                # Insert size before extension
                parts = image_url.rsplit(".", 1)
                if len(parts) == 2 and "?" not in parts[0]:
                    download_url = f"{parts[0]}_{max_width}x.{parts[1]}"

            resp = requests.get(download_url, stream=True, timeout=30)
            resp.raise_for_status()

            from urllib.parse import urlparse
            parsed = urlparse(image_url)
            filename = os.path.basename(parsed.path)
            if not filename:
                filename = "shopify_image.jpg"
            filename = filename.split("?")[0]

            save_path = os.path.join(save_dir, filename)
            with open(save_path, "wb") as f:
                for chunk in resp.iter_content(8192):
                    f.write(chunk)
            return save_path
        except requests.RequestException as e:
            return {"error": str(e)}
