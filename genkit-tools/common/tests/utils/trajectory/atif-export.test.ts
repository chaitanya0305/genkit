/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { createHash } from 'crypto';
import { describe, expect, it } from 'vitest';
import {
  ATIF_SCHEMA_VERSION,
  AtifTrajectorySchema,
} from '../../../src/types/atif.js';
import { toAtifTrajectory } from '../../../src/utils/trajectory/atif-export.js';
import { version as toolsCommonVersion } from '../../../src/utils/version.js';
import { makeBundle, makeStep } from './mock_data.js';

const TINY_PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BYTES.toString('base64')}`;
const TINY_PNG_SHA256 = createHash('sha256')
  .update(TINY_PNG_BYTES)
  .digest('hex');

const TINY_MP3_BYTES = Buffer.from([73, 68, 51, 3, 0, 0, 0, 0]);
const TINY_MP3_DATA_URL = `data:audio/mp3;base64,${TINY_MP3_BYTES.toString('base64')}`;
const TINY_MP3_SHA256 = createHash('sha256')
  .update(TINY_MP3_BYTES)
  .digest('hex');

describe('toAtifTrajectory', () => {
  it('throws when root trajectory is missing from the bundle', () => {
    expect(() =>
      toAtifTrajectory({ rootTrajectoryId: 'missing', trajectories: {} })
    ).toThrow("Root trajectory 'missing' not found in bundle.");
  });

  it('exports basic user and agent steps with metrics and reasoning', () => {
    const bundle = makeBundle(
      'root-1',
      {
        agentName: 'weatherAgent',
        startTime: 1_700_000_000_000,
        endTime: 1_700_000_002_000,
        usage: {
          inputTokens: 100,
          outputTokens: 40,
          cachedContentTokens: 20,
          thoughtsTokens: 15,
        },
        steps: [
          makeStep({
            stepId: 's1',
            stepNumber: 1,
            source: 'user',
            startTime: 1_700_000_000_100,
            endTime: 1_700_000_000_100,
            content: [{ text: 'What is the weather?' }],
          }),
          makeStep({
            stepId: 's2',
            stepNumber: 2,
            traceId: 'trace-1',
            spanId: 'span-m1',
            turnIndex: 0,
            source: 'agent',
            model: 'googleai/gemini-2.5-flash',
            startTime: 1_700_000_000_200,
            endTime: 1_700_000_001_500,
            finishReason: 'stop',
            content: [
              { reasoning: 'Need to answer clearly.' },
              { text: 'It is sunny.' },
            ],
            usage: {
              inputTokens: 100,
              outputTokens: 40,
              cachedContentTokens: 20,
              thoughtsTokens: 15,
            },
          }),
        ],
      },
      {},
      'sess-1'
    );

    const { trajectory, mediaFiles } = toAtifTrajectory(bundle);

    expect(mediaFiles).toEqual([]);
    expect(AtifTrajectorySchema.parse(trajectory)).toMatchObject({
      schema_version: ATIF_SCHEMA_VERSION,
      session_id: 'sess-1',
      trajectory_id: 'root-1',
      agent: {
        name: 'weatherAgent',
        version: toolsCommonVersion,
        model_name: 'googleai/gemini-2.5-flash',
      },
      steps: [
        {
          step_id: 1,
          timestamp: new Date(1_700_000_000_100).toISOString(),
          source: 'user',
          message: 'What is the weather?',
        },
        {
          step_id: 2,
          timestamp: new Date(1_700_000_000_200).toISOString(),
          source: 'agent',
          message: 'It is sunny.',
          reasoning_content: 'Need to answer clearly.',
          metrics: {
            prompt_tokens: 100,
            completion_tokens: 40,
            cached_tokens: 20,
            extra: { genkit: { thoughtsTokens: 15 } },
          },
          extra: {
            genkit: {
              stepId: 's2',
              traceId: 'trace-1',
              spanId: 'span-m1',
              turnIndex: 0,
              latencyMs: 1300,
              finishReason: 'stop',
            },
          },
        },
      ],
      final_metrics: {
        total_prompt_tokens: 100,
        total_completion_tokens: 40,
        total_cached_tokens: 20,
        total_steps: 2,
        extra: { genkit: { thoughtsTokens: 15 } },
      },
    });
    // Same model as agent.model_name is omitted on the step per ATIF convention.
    expect(trajectory.steps[1].model_name).toBeUndefined();
  });

  it('resolves agent version priority from options, metadata, and package version', () => {
    const withMeta = makeBundle('r1', {
      metadata: { agentVersion: 'meta/2.0.0' },
      steps: [makeStep({ content: [{ text: 'ok' }] })],
    });

    expect(
      toAtifTrajectory(withMeta, { agentVersion: 'nodejs/1.50.0' }).trajectory
        .agent
    ).toEqual({
      name: 'genkit-agent',
      version: 'nodejs/1.50.0',
    });
    expect(toAtifTrajectory(withMeta).trajectory.agent.version).toBe(
      'meta/2.0.0'
    );
  });

  it('emits systemInstructions as step 1 followed by sequential step_ids', () => {
    const bundle = makeBundle('r1', {
      systemInstructions: 'Be concise.',
      steps: [
        makeStep({ stepId: 'u1', source: 'user', content: [{ text: 'Hi' }] }),
        makeStep({
          stepId: 'a1',
          source: 'agent',
          content: [{ text: 'Hello!' }],
        }),
      ],
    });

    const { trajectory } = toAtifTrajectory(bundle);

    expect(AtifTrajectorySchema.parse(trajectory).steps).toMatchObject([
      {
        step_id: 1,
        source: 'system',
        message: 'Be concise.',
        extra: { genkit: { systemInstructions: true } },
      },
      { step_id: 2, source: 'user', message: 'Hi' },
      { step_id: 3, source: 'agent', message: 'Hello!' },
    ]);
  });

  it('emits a valid placeholder step when trajectory has no steps or system instructions', () => {
    const bundle = makeBundle('empty-1', { steps: [] });

    const { trajectory } = toAtifTrajectory(bundle);

    expect(AtifTrajectorySchema.parse(trajectory).steps).toMatchObject([
      {
        step_id: 1,
        source: 'agent',
        message: '',
        extra: { genkit: { placeholder: true } },
      },
    ]);
  });

  it('maps tool definitions to OpenAI function schema and preserves extra tool metadata', () => {
    const bundle = makeBundle('r1', {
      tools: [
        {
          name: 'getWeather',
          key: '/tool/getWeather',
          description: 'Gets weather for a city',
          inputSchema: {
            type: 'object',
            properties: { city: { type: 'string' } },
          },
          outputSchema: { type: 'string' },
        },
      ],
      steps: [makeStep({ content: [{ text: 'Done' }] })],
    });

    const { trajectory } = toAtifTrajectory(bundle);

    expect(AtifTrajectorySchema.parse(trajectory)).toMatchObject({
      agent: {
        tool_definitions: [
          {
            type: 'function',
            function: {
              name: 'getWeather',
              description: 'Gets weather for a city',
              parameters: {
                type: 'object',
                properties: { city: { type: 'string' } },
              },
            },
          },
        ],
      },
      extra: {
        genkit: {
          toolExtras: {
            getWeather: {
              key: '/tool/getWeather',
              outputSchema: { type: 'string' },
            },
          },
        },
      },
    });
  });

  it('splits actions into tool_calls and observation results preserving HITL interrupt/resume and non-object inputs', () => {
    const bundle = makeBundle('r1', {
      steps: [
        makeStep({
          source: 'agent',
          actions: [
            {
              actionId: 'call-1',
              spanId: 'tool-span-1',
              name: 'confirmPayment',
              type: 'tool',
              status: 'interrupted',
              input: { amount: 50 },
              output: { approved: true },
              interrupt: { reason: 'confirm' },
              resume: { strategy: 'respond', payload: { approved: true } },
            },
            {
              actionId: 'call-2',
              name: 'echo',
              type: 'tool',
              status: 'success',
              input: 'raw-string-arg',
              output: 'echoed',
            },
          ],
        }),
      ],
    });

    const { trajectory } = toAtifTrajectory(bundle);

    expect(AtifTrajectorySchema.parse(trajectory).steps[0]).toMatchObject({
      tool_calls: [
        {
          tool_call_id: 'call-1',
          function_name: 'confirmPayment',
          arguments: { amount: 50 },
        },
        {
          tool_call_id: 'call-2',
          function_name: 'echo',
          arguments: { value: 'raw-string-arg' },
          extra: { genkit: { rawInput: 'raw-string-arg' } },
        },
      ],
      observation: {
        results: [
          {
            source_call_id: 'call-1',
            content: '{"approved":true}',
            extra: {
              genkit: {
                spanId: 'tool-span-1',
                status: 'interrupted',
                interrupt: { reason: 'confirm' },
                resume: { strategy: 'respond', payload: { approved: true } },
                rawOutput: { approved: true },
              },
            },
          },
          {
            source_call_id: 'call-2',
            content: 'echoed',
          },
        ],
      },
    });
  });

  it('omits observation for in-progress actions without output and uses error message for errored actions', () => {
    const bundle = makeBundle('r1', {
      steps: [
        makeStep({
          source: 'agent',
          actions: [
            {
              actionId: 'pending-1',
              name: 'slowTool',
              type: 'tool',
              status: 'in-progress',
              input: {},
            },
            {
              actionId: 'err-1',
              name: 'badTool',
              type: 'tool',
              status: 'error',
              error: { message: 'Network timeout' },
            },
          ],
        }),
      ],
    });

    const { trajectory } = toAtifTrajectory(bundle);
    const step = AtifTrajectorySchema.parse(trajectory).steps[0];

    expect(step.tool_calls).toMatchObject([
      {
        tool_call_id: 'pending-1',
        extra: { genkit: { status: 'in-progress' } },
      },
      { tool_call_id: 'err-1' },
    ]);
    expect(step.observation).toEqual({
      results: [
        {
          source_call_id: 'err-1',
          content: 'Network timeout',
          extra: {
            genkit: {
              status: 'error',
              error: { message: 'Network timeout' },
            },
          },
        },
      ],
    });
  });

  it('embeds delegated subagent trajectories recursively and links via subagent_trajectory_ref', () => {
    const bundle = makeBundle(
      'root-1',
      {
        agentName: 'coordinator',
        steps: [
          makeStep({
            source: 'agent',
            actions: [
              {
                actionId: 'del-1',
                name: 'delegate_to_researcher',
                type: 'subagent',
                status: 'success',
                input: { topic: 'ATIF' },
                output: 'Research summary',
                subtrajectoryId: 'sub-1',
              },
            ],
          }),
        ],
      },
      {
        'sub-1': {
          trajectoryId: 'sub-1',
          parentTrajectoryId: 'root-1',
          agentName: 'researcher',
          status: 'success',
          tools: [],
          startTime: 120,
          endTime: 180,
          steps: [
            makeStep({
              stepId: 'sub-s1',
              source: 'agent',
              content: [{ text: 'Research summary' }],
            }),
          ],
        },
      },
      'sess-multi'
    );

    const { trajectory } = toAtifTrajectory(bundle);
    const validated = AtifTrajectorySchema.parse(trajectory);

    expect(validated.steps[0].observation?.results[0]).toMatchObject({
      source_call_id: 'del-1',
      content: 'Research summary',
      subagent_trajectory_ref: [{ trajectory_id: 'sub-1' }],
    });
    expect(validated.subagent_trajectories).toMatchObject([
      {
        schema_version: ATIF_SCHEMA_VERSION,
        trajectory_id: 'sub-1',
        agent: { name: 'researcher' },
        steps: [{ step_id: 1, source: 'agent', message: 'Research summary' }],
      },
    ]);
    expect(validated.subagent_trajectories?.[0].session_id).toBeUndefined();
  });

  it('externalizes inline data: images and audio into SHA-256 deduplicated mediaFiles', () => {
    const bundle = makeBundle('r1', {
      steps: [
        makeStep({
          stepId: 'u1',
          source: 'user',
          content: [
            { text: 'Inspect these' },
            { media: { url: TINY_PNG_DATA_URL, contentType: 'image/png' } },
            { media: { url: TINY_PNG_DATA_URL } },
            { media: { url: TINY_MP3_DATA_URL, contentType: 'audio/mp3' } },
          ],
        }),
      ],
    });

    const { trajectory, mediaFiles } = toAtifTrajectory(bundle);
    const expectedImgPath = `images/${TINY_PNG_SHA256}.png`;
    const expectedAudioPath = `audio/${TINY_MP3_SHA256}.mp3`;

    expect(AtifTrajectorySchema.parse(trajectory).steps[0].message).toEqual([
      { type: 'text', text: 'Inspect these' },
      {
        type: 'image',
        source: { media_type: 'image/png', path: expectedImgPath },
      },
      {
        type: 'image',
        source: { media_type: 'image/png', path: expectedImgPath },
      },
      {
        type: 'audio',
        source: { media_type: 'audio/mpeg', path: expectedAudioPath },
      },
    ]);
    expect(mediaFiles).toEqual([
      {
        path: expectedImgPath,
        mediaType: 'image/png',
        data: new Uint8Array(TINY_PNG_BYTES),
      },
      {
        path: expectedAudioPath,
        mediaType: 'audio/mpeg',
        data: new Uint8Array(TINY_MP3_BYTES),
      },
    ]);
  });

  it('keeps inline data URLs inline when externalizeMedia is false and supports remote media URLs', () => {
    const bundle = makeBundle('r1', {
      steps: [
        makeStep({
          source: 'user',
          content: [
            { media: { url: TINY_PNG_DATA_URL, contentType: 'image/png' } },
            { media: { url: 'https://example.com/photo.jpg?sig=123' } },
          ],
        }),
      ],
    });

    const { trajectory, mediaFiles } = toAtifTrajectory(bundle, {
      externalizeMedia: false,
    });

    expect(mediaFiles).toEqual([]);
    expect(AtifTrajectorySchema.parse(trajectory).steps[0].message).toEqual([
      {
        type: 'image',
        source: { media_type: 'image/png', path: TINY_PNG_DATA_URL },
      },
      {
        type: 'image',
        source: {
          media_type: 'image/jpeg',
          path: 'https://example.com/photo.jpg?sig=123',
        },
      },
    ]);
  });

  it('preserves unsupported media and non-ATIF parts in extra.genkit.unsupportedParts', () => {
    const bundle = makeBundle('r1', {
      steps: [
        makeStep({
          source: 'user',
          content: [
            { text: 'Check attachment' },
            {
              media: {
                url: 'https://example.com/clip.mp4',
                contentType: 'video/mp4',
              },
            },
            { media: { url: 'data:image/png;base64,!!!not-base64!!!' } },
            { resource: { uri: 'file:///tmp/readme.md' } },
          ],
        }),
      ],
    });

    const { trajectory, mediaFiles } = toAtifTrajectory(bundle);
    const step = AtifTrajectorySchema.parse(trajectory).steps[0];

    expect(mediaFiles).toEqual([]);
    expect(step.message).toBe('Check attachment');
    expect(step.extra?.genkit).toMatchObject({
      unsupportedParts: [
        {
          media: {
            url: 'https://example.com/clip.mp4',
            contentType: 'video/mp4',
          },
        },
        { media: { url: 'data:image/png;base64,!!!not-base64!!!' } },
        { resource: { uri: 'file:///tmp/readme.md' } },
      ],
    });
  });

  it('sets per-step model_name only when different from agent.model_name and maps compaction metadata', () => {
    const bundle = makeBundle('r1', {
      steps: [
        makeStep({
          stepId: 's1',
          source: 'agent',
          model: 'googleai/gemini-2.5-flash',
          content: [{ text: 'First' }],
        }),
        makeStep({
          stepId: 's2',
          source: 'system',
          content: [{ text: 'Compacted history' }],
          metadata: { compaction: { messagesCompacted: 10 } },
        }),
        makeStep({
          stepId: 's3',
          source: 'agent',
          model: 'googleai/gemini-2.5-pro',
          content: [{ text: 'Second' }],
        }),
      ],
    });

    const { trajectory } = toAtifTrajectory(bundle);
    const validated = AtifTrajectorySchema.parse(trajectory);

    expect(validated.agent.model_name).toBe('googleai/gemini-2.5-flash');
    expect(validated.steps[0].model_name).toBeUndefined();
    expect(validated.steps[1].extra).toMatchObject({
      context_management: { messagesCompacted: 10 },
    });
    expect(validated.steps[2].model_name).toBe('googleai/gemini-2.5-pro');
  });

  it('externalizes multipart tool response media and deduplicates across parent and subagent', () => {
    const bundle = makeBundle(
      'root-1',
      {
        steps: [
          makeStep({
            source: 'agent',
            actions: [
              {
                actionId: 't1',
                name: 'screenshot',
                type: 'tool',
                status: 'success',
                content: [
                  { text: 'Captured' },
                  { media: { url: TINY_PNG_DATA_URL } },
                ],
              },
              {
                actionId: 'd1',
                name: 'delegate_to_vision',
                type: 'subagent',
                status: 'success',
                subtrajectoryId: 'sub-1',
              },
            ],
          }),
        ],
      },
      {
        'sub-1': {
          trajectoryId: 'sub-1',
          parentTrajectoryId: 'root-1',
          status: 'success',
          tools: [],
          startTime: 110,
          endTime: 150,
          steps: [
            makeStep({
              source: 'user',
              content: [{ media: { url: TINY_PNG_DATA_URL } }],
            }),
          ],
        },
      }
    );

    const { trajectory, mediaFiles } = toAtifTrajectory(bundle);
    const expectedPath = `images/${TINY_PNG_SHA256}.png`;

    expect(
      AtifTrajectorySchema.parse(trajectory).steps[0].observation?.results[0]
        .content
    ).toEqual([
      { type: 'text', text: 'Captured' },
      {
        type: 'image',
        source: { media_type: 'image/png', path: expectedPath },
      },
    ]);
    expect(mediaFiles).toHaveLength(1);
    expect(mediaFiles[0].path).toBe(expectedPath);
  });
});
