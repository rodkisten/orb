export function summarizeReadiness(sourceId, document, state) {
  const sourceKind =
    sourceId === "likes"
      ? "likes"
      : sourceId === "bookmarks"
        ? "bookmarks"
        : "list";

  const count = (value) =>
    Number.isSafeInteger(value) && value >= 0 ? value : null;

  return {
    service: "prisma-capture-diagnostics",
    event: "timeline-readiness",
    sourceKind,
    allowedOrigin: document.allowedOrigin === true,
    documentReady: document.ready === true,
    identityVerified: state.identityVerified === true,
    routeVerified: state.routeVerified === true,
    articleCount: count(document.articleCount),
    permalinkCount: count(document.permalinkCount),
    scrollTop: count(Math.floor(document.scrollTop)),
    scrollHeight: count(Math.floor(document.scrollHeight)),
    viewportHeight: count(document.viewportHeight),
    loading: document.loading === true,
    explicitEmpty: document.explicitEmpty === true,
    blocked: state.blocked === true,
    rateLimited: state.rateLimited === true,
    contentState: state.contentState,
  };
}

export function createReadinessReporter(
  sourceId,
  emit = (event) => console.log(JSON.stringify(event)),
) {
  let previous = "";
  let emitted = 0;

  return (document, state) => {
    try {
      const event = summarizeReadiness(sourceId, document, state);

      const signature = JSON.stringify(event);

      if (signature === previous || emitted >= 32) return;

      previous = signature;
      emitted++;

      emit(event);
    } catch {
      // Diagnostics must not affect capture behavior.
    }
  };
}
