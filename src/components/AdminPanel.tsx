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

type TraktStatus = {
  configured: boolean;
  connected: boolean;
  username: string | null;
  expiresAt: string | null;
  secretMissing: boolean;
};

export default function AdminPanel({
  runs,
  items,
  trakt,
}: {
  runs: SyncRun[];
  items: ItemOption[];
  trakt: TraktStatus;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function sync(source: string) {
    setBusy(true);
    setMessage(`Syncing ${source}...`);
    const response = await fetch("/api/admin/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source }),
    });
    const json = await response.json();
    setBusy(false);
    setMessage(JSON.stringify(json));
    if (response.ok) window.location.reload();
  }

  async function upload(form: HTMLFormElement) {
    setBusy(true);
    const response = await fetch("/api/admin/import/goodreads", {
      method: "POST",
      body: new FormData(form),
    });
    const json = await response.json();
    setBusy(false);
    setMessage(JSON.stringify(json));
    if (response.ok) window.location.reload();
  }

  async function saveExtension(form: HTMLFormElement) {
    const data = new FormData(form);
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
    const json = await response.json();
    setMessage(JSON.stringify(json));
  }

  async function disconnectTrakt() {
    setBusy(true);
    setMessage("Disconnecting Trakt...");
    const response = await fetch("/api/admin/trakt/disconnect", { method: "POST" });
    const json = await response.json();
    setBusy(false);
    setMessage(JSON.stringify(json));
    if (response.ok) window.location.reload();
  }

  return (
    <div style={{ display: "grid", gap: "2rem" }}>
      <section>
        <h2 className="display" style={{ fontSize: "2rem" }}>
          Trakt
        </h2>
        <p className="meta">
          {trakt.connected
            ? `Connected as @${trakt.username ?? "unknown"}`
            : "Not connected"}
        </p>
        {trakt.secretMissing ? (
          <p className="meta">
            TRAKT_CLIENT_SECRET is missing. Add it to the environment before connecting Trakt.
          </p>
        ) : null}
        <div className="toolbar">
          {trakt.configured && !trakt.connected ? (
            <a className="btn" href="/api/admin/trakt/login" style={{ display: "inline-block" }}>
              Connect Trakt
            </a>
          ) : null}
          {trakt.connected ? (
            <button className="btn-quiet" type="button" disabled={busy} onClick={() => void disconnectTrakt()}>
              Disconnect
            </button>
          ) : null}
        </div>
      </section>

      <section>
        <h2 className="display" style={{ fontSize: "2rem" }}>
          Sync
        </h2>
        <div className="toolbar">
          {["all", "hltb", "exophase", "trakt", "bgg", "tiyatrolar"].map((source) => (
            <button key={source} className="btn-quiet" type="button" disabled={busy} onClick={() => sync(source)}>
              {source}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h2 className="display" style={{ fontSize: "2rem" }}>
          Goodreads CSV
        </h2>
        <form
          className="admin-form toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            void upload(event.currentTarget);
          }}
        >
          <input type="file" name="file" accept=".csv,text/csv" required />
          <button className="btn" type="submit" disabled={busy}>
            Import
          </button>
        </form>
      </section>

      <section>
        <h2 className="display" style={{ fontSize: "2rem" }}>
          Local notes
        </h2>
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
        <h2 className="display" style={{ fontSize: "2rem" }}>
          Recent runs
        </h2>
        <ul>
          {runs.map((run) => (
            <li key={run.id} className="meta">
              {run.source} · {run.status} · {run.itemsUpserted}/{run.itemsProcessed}
              {run.message ? ` · ${run.message}` : ""}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
