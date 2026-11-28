// JSON lines on stdout, the same shape as the other services. The log shipper copies them to Loki when LOKI_URL is set.
export function log(fields: Record<string, unknown>): void {
  const severity = (fields.severity as string | undefined) ?? 'info';
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), service: 'notification-service', severity, ...fields }));
}
