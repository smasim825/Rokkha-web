/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { unoptimized: true },

  async headers() {
    return [
      {
        source: "/api/:path*",
        headers: [
          // Allow the Frontend (and mobile apps in a browser/webview) to call this API.
          // In production replace * with your actual deployed frontend domain.
          { key: "Access-Control-Allow-Origin", value: "*" },
          { key: "Access-Control-Allow-Methods", value: "GET, POST, PATCH, OPTIONS" },
          { key: "Access-Control-Allow-Headers", value: "Content-Type" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
