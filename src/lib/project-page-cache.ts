import type { AnyRouter } from "@tanstack/react-router";

/**
 * Drops every cached copy of one project's page. The page keeps a hover
 * preload for five minutes (#762), so after a write that changes what it
 * shows, a preload from before the write is what the next click would get.
 *
 * `clearCache` leaves the match on screen alone, so a caller standing on that
 * page navigates away first. The route id test matters: the pathless
 * `/_public` layout's match carries `projectId` too.
 */
export function clearProjectPageCache(
  router: Pick<AnyRouter, "clearCache">,
  projectId: string
): void {
  router.clearCache({
    filter: (match) =>
      match.routeId === "/_public/projects/$projectId" &&
      match.params.projectId === projectId,
  });
}
