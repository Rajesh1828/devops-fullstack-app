import { describe, it, expect, vi } from "vitest";
import request from "supertest";

// Mock the DB so unit tests run in CI without Postgres
vi.mock("../src/db.js", () => ({
  pool: {
    query: vi.fn(async (sql: string) => {
      if (sql.startsWith("SELECT * FROM tasks")) return { rows: [{ id: 1, title: "t", completed: false }] };
      if (sql.startsWith("INSERT")) return { rows: [{ id: 2, title: "new", completed: false }] };
      return { rows: [{ "?column?": 1 }], rowCount: 1 };
    }),
  },
}));

const { app } = await import("../src/app.js");

describe("API", () => {
  it("GET /health returns ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("GET /ready returns ready", async () => {
    const res = await request(app).get("/ready");
    expect(res.status).toBe(200);
  });

  it("GET /api/tasks lists tasks", async () => {
    const res = await request(app).get("/api/tasks");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });

  it("POST /api/tasks validates title", async () => {
    const res = await request(app).post("/api/tasks").send({});
    expect(res.status).toBe(400);
  });

  it("POST /api/tasks creates a task", async () => {
    const res = await request(app).post("/api/tasks").send({ title: "new" });
    expect(res.status).toBe(201);
    expect(res.body.title).toBe("new");
  });

  it("GET /metrics exposes prometheus metrics", async () => {
    const res = await request(app).get("/metrics");
    expect(res.text).toContain("http_request_duration_seconds");
  });
});
