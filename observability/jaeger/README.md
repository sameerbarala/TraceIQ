Jaeger all-in-one (in-memory, bounded by MEMORY_MAX_TRACES). Receives OTLP from the collector on :4317.
TraceIQ reads traces through the Jaeger query HTTP API (`/api/services`, `/api/traces`, `/api/traces/{id}`).
Traces are lost when the jaeger container restarts — documented limitation; persisted evidence snapshots in
TraceIQ keep the trace excerpts used by investigations.
