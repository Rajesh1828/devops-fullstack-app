export interface Task {
  id: number;
  title: string;
  completed: boolean;
  created_at: string;
}

// Relative URL: works behind Vite proxy, nginx and K8s ingress alike.
const BASE = import.meta.env.VITE_API_URL ?? "/api";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.status === 204 ? (undefined as T) : res.json();
}

export const api = {
  list: () => req<Task[]>("/tasks"),
  create: (title: string) => req<Task>("/tasks", { method: "POST", body: JSON.stringify({ title }) }),
  toggle: (t: Task) =>
    req<Task>(`/tasks/${t.id}`, { method: "PATCH", body: JSON.stringify({ completed: !t.completed }) }),
  remove: (id: number) => req<void>(`/tasks/${id}`, { method: "DELETE" }),
};
