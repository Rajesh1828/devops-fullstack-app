import { Router } from "express";
import { pool } from "../db.js";

export const tasksRouter = Router();

tasksRouter.get("/", async (_req, res) => {
  const { rows } = await pool.query("SELECT * FROM tasks ORDER BY id DESC");
  res.json(rows);
});

tasksRouter.post("/", async (req, res) => {
  const title = String(req.body?.title ?? "").trim();
  if (!title) return res.status(400).json({ error: "title is required" });
  const { rows } = await pool.query(
    "INSERT INTO tasks (title) VALUES ($1) RETURNING *",
    [title],
  );
  res.status(201).json(rows[0]);
});

tasksRouter.patch("/:id", async (req, res) => {
  const { rows } = await pool.query(
    "UPDATE tasks SET completed = $1 WHERE id = $2 RETURNING *",
    [Boolean(req.body?.completed), Number(req.params.id)],
  );
  if (!rows[0]) return res.status(404).json({ error: "not found" });
  res.json(rows[0]);
});

tasksRouter.delete("/:id", async (req, res) => {
  const result = await pool.query("DELETE FROM tasks WHERE id = $1", [Number(req.params.id)]);
  if (result.rowCount === 0) return res.status(404).json({ error: "not found" });
  res.status(204).end();
});
