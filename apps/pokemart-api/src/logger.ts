export const serviceName = 'pokemart-api';

export function log(fields: Record<string, unknown>) {
  console.log(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      service: serviceName,
      environment: process.env.NODE_ENV ?? 'development',
      ...fields,
    }),
  );
}
