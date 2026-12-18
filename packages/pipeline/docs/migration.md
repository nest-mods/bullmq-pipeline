# Upgrade Pipeline

## 0.1.0 to 0.1.1

**Breaking change:** Pipeline owns its Redis state client. Both `forRoot` and
`forRootAsync` now expect ioredis `RedisOptions` in
`PipelineOptions.connection`. An existing client is rejected during startup.

```diff
- connection: new Redis(options),
+ connection: options,
```

1. Pass the original connection settings, including the state database and retry
   strategy. Keep the same Pipeline `prefix` and `bullmq.connection`.
2. Remove the client and shutdown hook if they served only Pipeline. If other
   modules use that client, keep managing it separately in your application.
3. Check that the [dashboard](../../dashboard/README.md) still reads the same
   state database and prefix. On shutdown, Pipeline drains workers, closes
   queues, then disconnects its own state client.

See the [complete module example](getting-started.md) for the new options.
