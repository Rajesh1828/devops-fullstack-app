import express from "express";
import cors from "cors";
import { config } from "./config.js";
import { pool } from "./db.js";
import { register, metricsMiddleware } from "./metrics.js";
import { tasksRouter } from "./routes/tasks.js";

export const app = express();

app.use(cors({ origin: config.corsOrigin }));
app.use(express.json());
app.use(metricsMiddleware);

// Liveness: process is up (used by K8s livenessProbe / Docker HEALTHCHECK)
app.get("/health", (_req, res) => {
  res.json({ status: "ok", version: config.appVersion });
});

// Readiness: can we reach the database? (used by K8s readinessProbe)
app.get("/ready", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ready" });
  } catch {
    res.status(503).json({ status: "db unavailable" });
  }
});

// Prometheus scrape endpoint
app.get("/metrics", async (_req, res) => {
  res.set("Content-Type", register.contentType);
  res.send(await register.metrics());
});

app.use("/api/tasks", tasksRouter);

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: "internal server error" });
});
