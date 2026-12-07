import express, { type Express } from "express";
import { fileURLToPath } from "node:url";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { serializeRequestLog } from "./lib/request-log";
import { publicPages } from "./lib/public-pages";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { CLERK_PROXY_PATH, clerkProxyMiddleware, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return serializeRequestLog(req);
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(
  clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(
      getClerkProxyHost(req) ?? "",
      process.env.CLERK_PUBLISHABLE_KEY,
    ),
  })),
);

app.use("/api", router);
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found" });
});

if (process.env.NODE_ENV === "production") {
  const publicDir = fileURLToPath(new URL("../../sweep-workbench/dist/public/", import.meta.url));
  const manifestPath = fileURLToPath(new URL("../../sweep-workbench/dist/public-pages.json", import.meta.url));
  app.use(publicPages(publicDir, manifestPath));
}

export default app;
