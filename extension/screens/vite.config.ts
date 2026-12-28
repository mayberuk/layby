import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    react({ compiler: true }),
    {
      name: "rules-scene",
      // Left to Vite, /rules serves rules.html, which is the rule list's own test page.
      configureServer: (server) => {
        server.middlewares.use((request, _response, next) => {
          if (request.url === "/rules") request.url = "/index.html";
          next();
        });
      },
    },
  ],
  server: { host: "127.0.0.1", port: 5178, strictPort: true },
});
