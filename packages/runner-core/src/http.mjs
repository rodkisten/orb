import { submitExecutionBatch } from './execution-batch.mjs';
import { createProtocolReply, negotiateProtocol } from './protocol/http.mjs';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { streamJobLogs } from './sse.mjs';
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value) => createHash('sha256').update(value).digest();

export function createRunnerServer({
  queue,
  worker,
  logs,
  token,
  info,
  fileIndex,
  artifactRoot,
  storageStatus,
}) {
  if (typeof token !== 'string' || token.length < 32)
    throw new Error('Runner token must contain at least 32 characters');
  const expected = digest('Bearer ' + token);
  return createServer({ requestTimeout: 10000, headersTimeout: 5000 }, async (req, res) => {
    const reply = createProtocolReply(req, res);
    if (negotiateProtocol(req.headers) === 'unsupported') {
      req.resume();
      return reply(406, null);
    }
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) {
      req.resume();
      return reply(401, { error: 'Unauthorized' });
    }
    try {
      const url = new URL(req.url, 'http://localhost');

      if (req.method === 'GET' && url.pathname === '/v1/execution/capabilities') {
        req.resume();

        return reply(200, {
          version: 1,
          execution: {
            single: true,
            atomicBatch: typeof queue.enqueueBatch === 'function',
            maxBatchJobs: 32,
            pipeline: typeof queue.enqueuePipeline === 'function',
            maxPipelineJobs: 32,
            dependencyScheduling: typeof queue.enqueuePipeline === 'function',
            failFastQueuedJobs: typeof queue.enqueuePipeline === 'function',

            immutableSha: true,
            idempotency: true,
            arbitraryShell: false,
            isolated: true,
          },
        });
      }

      if (req.method === 'POST' && url.pathname === '/v1/execution/batch') {
        if (typeof queue.enqueueBatch !== 'function') {
          req.resume();
          return reply(503, {
            error: 'Batch execution unavailable',
          });
        }

        let size = 0;
        const chunks = [];

        for await (const chunk of req) {
          size += chunk.length;

          if (size > 65536) {
            req.destroy();
            return;
          }

          chunks.push(chunk);
        }

        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));

        return reply(202, submitExecutionBatch(queue, input));
      }

      if (url.pathname === '/v1/execution/pipeline') {
        if (req.method === 'POST') {
          if (typeof queue.enqueuePipeline !== 'function') {
            req.resume();
            return reply(503, {
              error: 'Pipeline execution unavailable',
            });
          }

          let size = 0;
          const chunks = [];

          for await (const chunk of req) {
            size += chunk.length;

            if (size > 65536) {
              req.destroy();
              return;
            }

            chunks.push(chunk);
          }

          const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));

          return reply(202, queue.enqueuePipeline(input));
        }

        if (req.method === 'GET') {
          req.resume();

          const repository = url.searchParams.get('repository');
          const operationId = url.searchParams.get('operationId');

          if (
            !repository ||
            !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository) ||
            !operationId ||
            !/^[a-zA-Z0-9_.:-]{1,128}$/.test(operationId)
          ) {
            return reply(400, {
              error: 'Invalid pipeline identity',
            });
          }

          if (typeof queue.getPipeline !== 'function') {
            return reply(503, {
              error: 'Pipeline execution unavailable',
            });
          }

          const result = queue.getPipeline(repository, operationId);

          return result ? reply(200, result) : reply(404, { error: 'Pipeline not found' });
        }

        req.resume();
        return reply(405, { error: 'Method not allowed' });
      }

      if (req.method === 'GET' && url.pathname === '/admission') {
        req.resume();
        const admission = queue.admissionStatus();
        const activeIds = worker.activeIds;
        return reply(200, {
          ...admission,
          ...(Array.isArray(activeIds) && Number.isInteger(worker.size)
            ? {
                slots: {
                  total: worker.size,
                  active: activeIds.length,
                  available: Math.max(0, worker.size - activeIds.length),
                  activeIds,
                },
              }
            : {}),
        });
      }
      if (req.method === 'GET' && url.pathname === '/info') {
        req.resume();
        return reply(200, {
          ...info,
          ...(storageStatus ? { storage: storageStatus() } : {}),
        });
      }
      if (req.method === 'POST' && url.pathname === '/v1/files/context') {
        if (!fileIndex) {
          req.resume();
          return reply(503, { error: 'File index unavailable' });
        }
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8192) {
            req.destroy();
            return;
          }
          chunks.push(chunk);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        return reply(200, await fileIndex(input));
      }
      if (req.method === 'POST' && ['/jobs', '/jobs/idempotent'].includes(url.pathname)) {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8192) {
            req.destroy();
            return;
          }
          chunks.push(chunk);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (
          url.pathname === '/jobs/idempotent' &&
          (typeof input?.idempotencyKey !== 'string' ||
            !/^[a-f0-9]{64}$/.test(input.idempotencyKey))
        )
          return reply(400, { error: 'Idempotency key required' });
        return reply(202, { id: queue.enqueue(input) });
      }
      if (req.method === 'GET' && url.pathname === '/jobs/logs') {
        const page = logs.tail(Number(url.searchParams.get('after') ?? 0));
        return reply(200, {
          ...page,
          events: page.events.map((event) => {
            const job = queue.get(event.jobId);
            return { ...event, repository: job?.repository, task: job?.task };
          }),
        });
      }
      const match = /^\/jobs\/([a-f0-9-]{36})(?:\/(logs|cancel|events|artifact|manifest))?$/.exec(
        url.pathname,
      );
      if (!match) return reply(404, { error: 'Not found' });
      const [, id, action] = match;
      const job = queue.get(id);
      if (!job) return reply(404, { error: 'Not found' });
      if (req.method === 'GET' && ['artifact', 'manifest'].includes(action)) {
        if (!artifactRoot || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
          return reply(404, { error: 'Not found' });
        const directory = join(artifactRoot, id);
        let manifest, file, metadata;
        try {
          manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
          file = join(directory, 'artifact.tar');
          metadata = await stat(file);
          if (!metadata.isFile() || metadata.size !== manifest.bytes || manifest.jobId !== id)
            throw new Error('Invalid artifact');
        } catch {
          return reply(404, { error: 'Artifact unavailable' });
        }
        if (action === 'manifest') return reply(200, manifest);
        res.writeHead(200, {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': 'attachment; filename="artifact.tar"',
          'Content-Length': metadata.size,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        try {
          await pipeline(createReadStream(file), res);
        } catch {
          res.destroy();
        }
        return;
      }
      if (req.method === 'GET' && !action) {
        const { result, ...metadata } = job;
        const parsed = result ? JSON.parse(result) : null;
        if (parsed) delete parsed.output;
        return reply(200, { ...metadata, result: parsed });
      }
      if (req.method === 'GET' && action === 'events') {
        return streamJobLogs(req, res, { id, queue, logs });
      }
      if (req.method === 'GET' && action === 'logs') {
        return reply(
          200,
          logs.read(
            id,
            Number(url.searchParams.get('after') ?? 0),
            Number(url.searchParams.get('limit') ?? 32),
          ),
        );
      }
      if (req.method === 'POST' && action === 'cancel') {
        req.resume();
        const accepted = worker.cancel(id);
        return reply(accepted ? 202 : 409, { accepted });
      }
      return reply(405, { error: 'Method not allowed' });
    } catch (error) {
      if (error?.code === 'IDEMPOTENCY_CONFLICT')
        return reply(409, { error: 'Idempotency key already used' });
      if (error?.code === 'RUNNER_STORAGE_MAINTENANCE')
        return reply(503, {
          error: 'Runner storage maintenance',
          code: 'storage_maintenance',
          retryable: true,
        });
      if (error?.code === 'RUNNER_DRAINING')
        return reply(503, {
          error: 'Runner is draining',
          code: 'runner_draining',
        });
      // Emit only known validation reasons. Never expose stack traces, paths,
      // tokens or unexpected infrastructure exception messages to clients.
      const safeErrors = {
        'Repository outside configured owner scope or invalid': 'invalid_repository_scope',
        'Immutable commit SHA required': 'invalid_sha',
        'Unsupported task': 'unsupported_task',
        'Invalid CLI arguments': 'invalid_cli_arguments',
        'Invalid input': 'invalid_input',
        'Invalid batch input': 'invalid_batch_input',
        'Invalid pipeline input': 'invalid_pipeline_input',
        'Invalid pipeline job': 'invalid_pipeline_job',
        'Invalid pipeline dependencies': 'invalid_pipeline_dependencies',
        'Pipeline dependency cycle': 'pipeline_dependency_cycle',

        'Invalid batch job': 'invalid_batch_job',
        'Invalid batch size': 'invalid_batch_size',
        'Invalid batch idempotency key': 'invalid_batch_key',
      };
      const code =
        error instanceof SyntaxError
          ? 'invalid_json'
          : Object.hasOwn(safeErrors, error?.message)
            ? safeErrors[error.message]
            : undefined;
      return reply(code ? 400 : 500, {
        error:
          code === 'invalid_json'
            ? 'Invalid JSON request'
            : code
              ? error.message
              : 'Runner operation failed',
        code: code ?? 'runner_internal_error',
      });
    }
  });
}
