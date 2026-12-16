# Tests

From the workspace root, start a disposable Redis process on loopback only:

```sh
redis-server --bind 127.0.0.1 --port 16379 --save '' --appendonly no
```

In another shell run `PIPELINE_TEST_REDIS_PORT=16379 deno task test:pipeline`.
Stop Redis when done. Without a port only the offline cases run. The tests build
the Node package, load it by its public name, and run real Nest and BullMQ
workers with isolated prefixes. Never point them at application data.
