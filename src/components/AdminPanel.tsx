import { useState } from "react";

type SyncRun = {
  id: number;
  source: string;
  status: string;
  itemsProcessed: number;
  itemsUpserted: number;
  message: string | null;
  finishedAt: string | null;
};

type ItemOption = { id: number; title: string; slug: string };

export default function AdminPanel({ runs, items }: { runs: SyncRun[]; items: ItemOption[] }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function readJson(response: Response) {
    try {
      return await response.json();
    } catch {
      return { error: "Invalid response" };
    }
  }

  async function sync(source: string) {
    setBusy(true);
    setMessage(`Syncing ${source}...`);
    try {
      const response = await fetch("/api/admin/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source }),
      });
      const json = await readJson(response);
      setMessage(JSON.stringify(json));
      if (response.ok) window.location.reload();
    } catch (error) {
      setMessage(JSON.stringify({ error: error instanceof Error ? error.message : "Request failed" }));
    } finally {
      setBusy(false);
    }
  }

  async function upload(form: HTMLFormElement) {
    setBusy(true);
    try {
      const response = await fetch("/api/admin/import/goodreads", {
        method: "POST",
        body: new FormData(form),
      });
      const json = await readJson(response);
      setMessage(JSON.stringify(json));
      if (response.ok) window.location.reload();
    } catch (error) {
      setMessage(JSON.stringify({ error: error instanceof Error ? error.message : "Request failed" }));
    } finally {
      setBusy(false);
    }
  }

  async function uploadJson(form: HTMLFormElement) {
    setBusy(true);
    try {
      const file = new FormData(form).get("file");
      if (!(file instanceof File)) {
        setMessage(JSON.stringify({ error: "JSON file is required" }));
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(await file.text());
      } catch {
        setMessage(JSON.stringify({ error: "Invalid JSON" }));
        return;
      }
      const response = await fetch("/api/admin/import/exophase", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await readJson(response);
      setMessage(JSON.stringify(json));
      if (response.ok) window.location.reload();
    } catch (error) {
      setMessage(JSON.stringify({ error: error instanceof Error ? error.message : "Request failed" }));
    } finally {
      setBusy(false);
    }
  }

  async function saveExtension(form: HTMLFormElement) {
    const data = new FormData(form);
    try {
      const response = await fetch("/api/admin/extensions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mediaItemId: Number(data.get("mediaItemId")),
          customNotes: String(data.get("customNotes") ?? ""),
          tags: String(data.get("tags") ?? ""),
          extraPlaytimeMinutes: data.get("extraPlaytimeMinutes")
            ? Number(data.get("extraPlaytimeMinutes"))
            : null,
          customWatchedDate: String(data.get("customWatchedDate") ?? "") || null,
          isFavorite: data.get("isFavorite") === "on",
        }),
      });
      const json = await readJson(response);
      setMessage(JSON.stringify(json));
    } catch (error) {
      setMessage(JSON.stringify({ error: error instanceof Error ? error.message : "Request failed" }));
    }
  }

  const sources = ["all", "hltb", "exophase", "trakt", "bgg", "tiyatrolar"] as const;

  return (
    <div className="admin-stack">
      <section>
        <div className="section-head">
          <h2>Sync sources</h2>
        </div>
        <div className="table-scroll">
        <table className="ledger">
          <thead>
            <tr>
              <th>Source</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {sources.map((source) => (
              <tr key={source}>
                <td className="mono">{source}</td>
                <td>
                  <button className="btn-quiet" type="button" disabled={busy} onClick={() => sync(source)}>
                    Sync {source}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>Goodreads CSV</h2>
        </div>
        <form
          className="admin-form toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            void upload(event.currentTarget);
          }}
        >
          <input type="file" name="file" accept=".csv,text/csv" required />
          <button className="btn" type="submit" disabled={busy}>
            Import CSV
          </button>
        </form>
      </section>

      <section>
        <div className="section-head">
          <h2>Exophase JSON</h2>
        </div>
        <form
          className="admin-form toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            void uploadJson(event.currentTarget);
          }}
        >
          <input type="file" name="file" accept=".json,application/json" required />
          <button className="btn" type="submit" disabled={busy}>
            Import JSON
          </button>
        </form>
      </section>

      <section>
        <div className="section-head">
          <h2>Local notes</h2>
        </div>
        <form
          className="admin-form"
          style={{ display: "grid", gap: "0.7rem", maxWidth: "36rem" }}
          onSubmit={(event) => {
            event.preventDefault();
            void saveExtension(event.currentTarget);
          }}
        >
          <select name="mediaItemId" required>
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
          <textarea name="customNotes" rows={4} placeholder="Notes" />
          <input name="tags" placeholder="Tags, comma separated" />
          <input name="extraPlaytimeMinutes" type="number" placeholder="Extra playtime minutes" />
          <input name="customWatchedDate" type="date" />
          <label>
            <input name="isFavorite" type="checkbox" /> Favorite
          </label>
          <button className="btn" type="submit">
            Save extension
          </button>
        </form>
      </section>

      {message ? <pre className="meta">{message}</pre> : null}

      <section>
        <div className="section-head">
          <h2>Recent runs</h2>
        </div>
        <div className="table-scroll">
        <table className="ledger">
          <thead>
            <tr>
              <th>Source</th>
              <th>Status</th>
              <th>Saved</th>
              <th>Finished</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id}>
                <td className="mono">{run.source}</td>
                <td>
                  <span className={run.status === "success" ? "badge" : "badge badge-muted"}>{run.status}</span>
                </td>
                <td className="mono">
                  {run.itemsUpserted}/{run.itemsProcessed}
                </td>
                <td className="mono">{run.finishedAt ?? "—"}</td>
                <td className="meta">{run.message ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </section>
    </div>
  );
}
