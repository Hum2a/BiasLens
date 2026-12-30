/** Reviewers: stories whose memes are spreading fast or being reported, and which templates cause trouble (PRJ-6208). */
import { useEffect, useState } from "react";
import type { MemeWatch, TemplateRisk } from "@biaslens/shared";
import { asLoadError, getJson } from "./load";

const LEVELS: Record<TemplateRisk["level"], string> = { low: "Low", raised: "Raised", high: "High", too_few: "Too few memes to say" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function MemeWatchPanel({ signedIn }: { signedIn: Record<string, string> }) {
  const [data, setData] = useState<MemeWatch | null>(null);
  const [error, setError] = useState("");
  // Loaded with the inbox, not on opening, so an urgent story shows in the heading.
  const key = JSON.stringify(signedIn);
  useEffect(() => {
    let gone = false;
    const load = () =>
      getJson<MemeWatch>("/api/v1/admin/meme-watch", { headers: JSON.parse(key) as Record<string, string> }).then(
        (d) => !gone && (setData(d), setError("")),
        (e) => !gone && setError(asLoadError(e).message),
      );
    void load();
    const timer = setInterval(() => void load(), 300_000);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [key]);
  const urgent = data?.spikes.filter((s) => s.level === "critical").length ?? 0;
  return (
    <details className="suggest meme-watch" open={urgent > 0 || undefined}>
      <summary>
        Memes to watch{data ? ` (${data.spikes.length}${urgent ? `, ${urgent} urgent` : ""})` : ""}
      </summary>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          {data.spikes.length === 0 && <p>Nothing unusual in the last day.</p>}
          <ul className="suggest__list">
            {data.spikes.map((s) => (
              <li key={s.clusterId}>
                <strong>{s.headline ?? "Story no longer stored"}</strong>
                <p>
                  {s.level === "critical" ? "Urgent" : "Busy"}: {s.reasons.join("; ")}.
                </p>
              </li>
            ))}
          </ul>
          <p className="panel__meta">
            Last {data.funnel.days} days: {data.funnel.made} made, {data.funnel.posted} posted, {data.funnel.didWell} did well, {data.funnel.reports} story reports, {data.funnel.withheld} withheld.
            {data.partial && " There were more than this page can count."}
          </p>
          {data.reviewersReached === 0 && <p>No reviewer has a webhook set up, so alerts are seen only here.</p>}
          {data.templates.length > 0 && (
            <div className="meme-watch__table" role="region" aria-label="Risk by meme template" tabIndex={0}>
              <table className="compare">
                <caption>Risk by meme template</caption>
                <thead>
                  <tr>
                    <th scope="col">Template</th>
                    <th scope="col">Risk</th>
                    <th scope="col">Memes</th>
                    <th scope="col">Withheld</th>
                    <th scope="col">On reported stories</th>
                  </tr>
                </thead>
                <tbody>
                  {data.templates.map((t) => (
                    <tr key={t.templateId}>
                      <th scope="row">{t.templateId}</th>
                      <td>
                        {LEVELS[t.level]}
                        {t.risk !== null && ` (${t.risk} of 100)`}
                      </td>
                      <td>{t.memes}</td>
                      <td>{t.withheld}</td>
                      <td>{t.onReportedStories}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.alerts.length > 0 && (
            <>
              <h4>Alerts sent</h4>
              <ul>
                {data.alerts.map((a) => (
                  <li key={`${a.at}${a.clusterId}`}>
                    {when(a.at)}: {a.reasons.join("; ")}. {a.told === 0 ? "No reviewer was told." : `${a.told} ${a.told === 1 ? "reviewer" : "reviewers"} told.`}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </details>
  );
}
