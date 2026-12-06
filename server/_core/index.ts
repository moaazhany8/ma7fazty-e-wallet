import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";

  async function startServer() {
    const app = express();
    const server = createServer(app);
    app.disable("x-powered-by");
  // Configure body parser with larger size limit for file uploads
	  app.use(express.json({ limit: "50mb" }));
	  app.use(express.urlencoded({ limit: "50mb", extended: true }));
	  app.use((req, res, next) => {
	    res.setHeader("X-Content-Type-Options", "nosniff");
	    res.setHeader("X-Frame-Options", "DENY");
	    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    const contentSecurityPolicy = process.env.NODE_ENV === "development"
      ? "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' http://127.0.0.1:3000 http://localhost:3000 ws://127.0.0.1:3000 ws://localhost:3000 https:; img-src 'self' data: https:; frame-ancestors 'none'"
      : "default-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'";
    res.setHeader("Content-Security-Policy", contentSecurityPolicy);
    if (process.env.NODE_ENV !== "development") res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
	    next();
	  });
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/manus-routes.json", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/json").sendFile("public/manus-routes.json", { root: process.cwd() });
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerOAuthRoutes(app);
  // tRPC API
	  app.use(
	    "/api/trpc",
	    (req, res, next) => {
	      if (req.method === "POST" && req.headers.origin) {
	        const expected = `${req.protocol}://${req.get("host")}`;
	        if (req.headers.origin !== expected) {
	          res.status(403).json({ error: "Cross-site mutation rejected" });
	          return;
	        }
	      }
	      next();
	    },
	    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });
