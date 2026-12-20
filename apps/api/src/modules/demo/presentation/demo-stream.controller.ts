import { Controller, Sse } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { map } from 'rxjs';

import { Public } from '../../../common/decorators/auth.decorators.js';
import { DemoStreamService } from '../demo-stream.service.js';

/** The same frame shape `@Sse` serialises for a real run. */
interface SseFrame {
  type: string;
  data: string;
}

/**
 * A recorded run, replayed as SSE (BACKEND.md §4).
 *
 * `@Public()` because its whole purpose is to be reachable before login works —
 * Jonathan points the panel at it on day one. That is only safe because the
 * route does not exist unless `DEMO_ENDPOINTS=true`: the module is not
 * imported, so this is a plain 404 in production rather than an open endpoint
 * somebody has to remember to guard (SECURITY.md).
 *
 * It serves a committed file. There is no run id, no kitchen and no user in it,
 * so there is nothing here for an unauthenticated caller to learn.
 */
@Controller({ path: 'demo', version: '1' })
export class DemoStreamController {
  public constructor(private readonly demo: DemoStreamService) {}

  @Public()
  @Sse('agent-run-sample/stream')
  public stream(): Observable<SseFrame> {
    return this.demo
      .replay()
      .pipe(map((frame) => ({ type: frame.event, data: JSON.stringify(frame.data) })));
  }
}
