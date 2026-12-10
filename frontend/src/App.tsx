import { useEffect, useState, type FormEvent } from "react";
import { api, type Task } from "./api";

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api.list().then(setTasks).then(() => setError(null)).catch((e) => setError(e.message));

  useEffect(() => {
    load();
  }, []);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await api.create(title).catch((e) => setError(e.message));
    setTitle("");
    load();
  };

  return (
    <main className="container">
      <h1>DevOps Task Board</h1>
      <p className="sub">React + Vite → Express API → PostgreSQL</p>

      <form onSubmit={add} className="row">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="New task…" />
        <button type="submit">Add</button>
      </form>

      {error && <p className="error">API error: {error}</p>}

      <ul>
        {tasks.map((t) => (
          <li key={t.id} className={t.completed ? "done" : ""}>
            <label>
              <input type="checkbox" checked={t.completed} onChange={() => api.toggle(t).then(load)} />
              {t.title}
            </label>
            <button className="del" onClick={() => api.remove(t.id).then(load)} aria-label="Delete">
              ✕
            </button>
          </li>
        ))}
        {tasks.length === 0 && !error && <li className="empty">No tasks yet.</li>}
      </ul>
    </main>
  );
}
