/** Limits are per process; leave room for autoscale replicas and deployment overlap. */
export function databasePoolConfig(production: boolean) {
  return {
    max: production ? 3 : 2,
    min: 0,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    maxLifetimeSeconds: 300,
  };
}
