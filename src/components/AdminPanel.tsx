import { useEffect, useState } from "react";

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

type ScheduleStatus = {
  enabled: boolean;
  intervalHours: number;
  running: boolean;
  lastFinishedAt: string | null;
  lastStatus: string | null;
  lastMessage: string | null;
  nextRunAt: string | null;
  sources: string[];
};

export default function AdminPanel({
  runs,
  items,
  trakt,
  schedule,
}: {
  runs: SyncRun[];
  items: ItemOption[];
  trakt: TraktStatus;
  schedule: ScheduleStatus;
}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [coverStatus, setCoverStatus] = useState("");

  useEffect(() => {
    void refreshCoverStatus();
  }, []);

  async function refreshCoverStatus() {
    try {
      const response = await fetch("/api/admin/covers/backfill");
      const json = await readJson(response);
      if (!response.ok) return;
      if (json.running) {
        setCoverStatus("Cover backfill running...");
        void pollCoverBackfill();
        return;
      }
      if (typeof json.error === "string" && json.error) {
        setCoverStatus(json.error);
        return;
      }
      if (typeof json.found === "number" && typeof json.stillMissing === "number") {
        setCoverStatus(`Found ${json.found} covers. ${json.stillMissing} still missing.`);
      }
    } catch {
      // Status is optional on first paint.
    }
  }

  async function pollCoverBackfill() {
    for (;;) {
      const response = await fetch("/api/admin/covers/backfill");
      const json = await readJson(response);
      if (!response.ok) {
        setMessage(typeof json.error === "string" ? json.error : JSON.stringify(json));
        return;
      }
      if (json.running) {
        setCoverStatus("Cover backfill running...");
        setMessage("Backfilling book covers...");
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      if (typeof json.error === "string" && json.error) {
        setCoverStatus(json.error);
        setMessage(json.error);
        return;
      }
      const found = typeof json.found === "number" ? json.found : 0;
      const stillMissing = typeof json.stillMissing === "number" ? json.stillMissing : 0;
      const summary = `Found ${found} covers. ${stillMissing} still missing.`;
      setCoverStatus(summary);
      setMessage(summary);
      return;
    }
  }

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
      if (!response.ok) {
        setMessage(typeof json.error === "string" ? json.error : JSON.stringify(json));
        return;
      }
      setMessage(JSON.stringify(json));
      window.location.reload();
    } catch (error) {
      setMessage(JSON.stringify({ error: error instanceof Error ? error.message : "Request failed" }));
    } finally {
      setBusy(false);
    }
  }

  async function backfillCovers() {
    setBusy(true);
    setMessage("Backfilling book covers...");
    try {
      const response = await fetch("/api/admin/covers/backfill", { method: "POST" });
      const json = await readJson(response);
      if (!response.ok) {
        setMessage(typeof json.error === "string" ? json.error : JSON.stringify(json));
        return;
      }
      await pollCoverBackfill();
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
      if (response.ok) {
        await pollCoverBackfill();
        window.location.reload();
      }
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

  async function disconnectTrakt() {
    setBusy(true);
    setMessage("Disconnecting Trakt...");
    try {
      const response = await fetch("/api/admin/trakt/disconnect", { method: "POST" });
      const json = await readJson(response);
      setMessage(JSON.stringify(json));
      if (response.ok) window.location.reload();
    } catch (error) {
      setMessage(JSON.stringify({ error: error instanceof Error ? error.message : "Request failed" }));
    } finally {
      setBusy(false);
    }
  }

  const sources = ["all", "hltb", "exophase", "trakt", "bgg", "tiyatrolar", "steam"] as const;
  const traktAccount = trakt.connected ? `@${trakt.username ?? "unknown"}` : "—";

  return (
    <div className="admin-stack">
      <section>
        <div className="section-head">
          <h2>Trakt</h2>
        </div>
        <div className="table-scroll">
          <table className="ledger">
            <thead>
              <tr>
                <th>Connection</th>
                <th>Account</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className={trakt.connected ? "badge" : "badge badge-muted"}>
                    {trakt.connected ? "connected" : "not connected"}
                  </span>
                </td>
                <td className="mono">{traktAccount}</td>
                <td>
                  {trakt.configured && !trakt.connected ? (
                    <a className="btn" href="/api/admin/trakt/login">
                      Connect Trakt
                    </a>
                  ) : null}
                  {trakt.connected ? (
                    <button className="btn-quiet" type="button" disabled={busy} onClick={() => void disconnectTrakt()}>
                      Disconnect
                    </button>
                  ) : null}
                  {!trakt.configured && !trakt.connected ? <span className="meta">Unavailable</span> : null}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="meta" style={{ marginTop: "0.7rem" }}>
          {trakt.connected ? `Connected as ${traktAccount}` : "Not connected"}
        </p>
        {trakt.secretMissing ? (
          <p className="meta">TRAKT_CLIENT_SECRET is missing. Add it to the environment before connecting Trakt.</p>
        ) : null}
      </section>

      <section>
        <div className="section-head">
          <h2>Daily schedule</h2>
        </div>
        <div className="table-scroll">
          <table className="ledger">
            <thead>
              <tr>
                <th>Status</th>
                <th>Interval</th>
                <th>Last run</th>
                <th>Next run</th>
                <th>Sources</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  <span className={schedule.enabled ? "badge" : "badge badge-muted"}>
                    {schedule.running ? "running" : schedule.enabled ? "enabled" : "off"}
                  </span>
                  {schedule.lastStatus ? <span className="meta"> {schedule.lastStatus}</span> : null}
                </td>
                <td className="mono">{schedule.intervalHours} h</td>
                <td className="mono">{schedule.lastFinishedAt ?? "never"}</td>
                <td className="mono">{schedule.enabled ? (schedule.nextRunAt ?? "pending") : "off"}</td>
                <td className="mono">{schedule.sources.join(", ")}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {schedule.lastMessage ? <p className="meta" style={{ marginTop: "0.7rem" }}>{schedule.lastMessage}</p> : null}
      </section>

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
        <p style={{ marginTop: "0.8rem" }}>
          <button className="btn-quiet" type="button" disabled={busy} onClick={() => void backfillCovers()}>
            Backfill book covers
          </button>
        </p>
        {coverStatus ? <p className="meta">{coverStatus}</p> : null}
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
