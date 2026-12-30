import { useState } from "react";
import { READER_DATA, deleteReaderData, exportReaderData } from "./readerData";

/** What this browser keeps, with a way to take it away or delete it (PRJ-6057). */
export function ReaderDataPanel({ onDownload }: { onDownload: (name: string, text: string, type: string) => void }) {
  const [sure, setSure] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const run = (work: () => void) => {
    try {
      work();
    } catch {
      setMessage("Your browser would not let the page read its storage.");
    }
  };
  return (
    <details className="report">
      <summary>Your data in this browser</summary>
      <p>BiasLens has no reader accounts. Your choices are kept in this browser, and we do not store them. The page sends us the ids of saved stories to load them, and your words when you search. This browser keeps:</p>
      <ul>
        {READER_DATA.map((d) => (
          <li key={d.what}>{d.what}</li>
        ))}
      </ul>
      <div className="card__actions">
        <button type="button" className="btn btn--ghost" onClick={() => run(() => onDownload("biaslens-my-data.json", exportReaderData(localStorage, new Date()), "application/json"))}>
          Download my data
        </button>
        {!sure && (
          <button type="button" className="btn btn--ghost" onClick={() => setSure(true)}>
            Delete my data
          </button>
        )}
      </div>
      {sure && (
        <div role="group" aria-label="Confirm deleting your data">
          <p>This deletes everything in the list and reloads the page. It cannot be undone. Reports you already sent stay with us, and you will lose the codes to follow them.</p>
          <div className="card__actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() =>
                run(() => {
                  deleteReaderData(localStorage);
                  window.location.reload();
                })
              }
            >
              Delete everything
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setSure(false)}>
              Keep it
            </button>
          </div>
        </div>
      )}
      <p role="status">{message}</p>
    </details>
  );
}
