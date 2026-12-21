**New**
- The original-file viewer can report what one STEP import consumed and produced: input length and SHA-256, position and index digests, ordered face ranges, WASM memory and any memory growth the browser refused. `viewer.evidence` holds it after a failed import, or after every open with `evidence: true` or `&evidence=1` (#889).

**Changed**
- The Toolkit browser check saves that record when the pump manifold fails, also fails when the record shows different input bytes or mesh buffers, and reports a closed page, context or browser as a finding. The WebKit import failure itself is not fixed (#889).
