/** Placeholders the same shape as what replaces them, so the page does not jump (PRJ-6030). */
export function RiverSkeleton() {
  return (
    <>
      <p className="sr-only" role="status">
        Loading headlines
      </p>
      <div className="river-skeleton" aria-hidden="true">
        <div className="river-meta skeleton-meta">
          <div className="skeleton skeleton--line" />
          <div className="skeleton skeleton--line skeleton--short" />
        </div>
        <div className="river">
          {[0, 1, 2, 3].map((i) => (
            <div className="card skeleton-card" key={i}>
              <div className="skeleton skeleton--line skeleton--short" />
              <div className="skeleton skeleton--title" />
              <div className="skeleton skeleton--title skeleton--short" />
              <div className="skeleton skeleton--bar" />
              <div className="skeleton skeleton--line" />
              <div className="skeleton skeleton--line skeleton--short" />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

/** Shown while a shared link's story loads. */
export function CompareSkeleton() {
  return (
    <section className="panel cluster-panel compare-skeleton" aria-busy="true">
      <p className="sr-only" role="status">
        Loading story
      </p>
      <div aria-hidden="true">
        <div className="skeleton skeleton--line skeleton--short" />
        <div className="skeleton skeleton--title" />
        <div className="skeleton skeleton--bar" />
        {[0, 1, 2, 3, 4].map((i) => (
          <div className="compare-skeleton__row" key={i}>
            <div className="skeleton skeleton--line" />
            <div className="skeleton skeleton--line" />
          </div>
        ))}
      </div>
    </section>
  );
}
