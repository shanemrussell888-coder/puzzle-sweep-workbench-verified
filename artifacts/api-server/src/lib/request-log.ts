/**
 * Keep request targets out of access logs: secrets can be placed in either
 * path segments or query strings if a client regresses.
 */
export function serializeRequestLog(req: {
  id?: string | number;
  method?: string;
  url?: string;
}) {
  return {
    id: req.id,
    method: req.method,
  };
}
