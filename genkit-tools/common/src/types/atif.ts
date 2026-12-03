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

import { z } from 'zod';

/** Current ATIF schema version emitted by Genkit exporters. */
export const ATIF_SCHEMA_VERSION = 'ATIF-v1.8' as const;

export const AtifImageMediaTypeSchema = z.enum([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
]);
export type AtifImageMediaType = z.infer<typeof AtifImageMediaTypeSchema>;

export const AtifAudioMediaTypeSchema = z.enum([
  'audio/wav',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'audio/aiff',
]);
export type AtifAudioMediaType = z.infer<typeof AtifAudioMediaTypeSchema>;

export const AtifImageSourceSchema = z
  .object({
    media_type: AtifImageMediaTypeSchema,
    path: z.string(),
  })
  .strict();
export type AtifImageSource = z.infer<typeof AtifImageSourceSchema>;

export const AtifAudioSourceSchema = z
  .object({
    media_type: AtifAudioMediaTypeSchema,
    path: z.string(),
    duration_sec: z.number().nonnegative().optional(),
  })
  .strict();
export type AtifAudioSource = z.infer<typeof AtifAudioSourceSchema>;

export const AtifContentPartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string() }).strict(),
  z
    .object({ type: z.literal('image'), source: AtifImageSourceSchema })
    .strict(),
  z
    .object({ type: z.literal('audio'), source: AtifAudioSourceSchema })
    .strict(),
]);
export type AtifContentPart = z.infer<typeof AtifContentPartSchema>;

export const AtifToolCallSchema = z
  .object({
    tool_call_id: z.string(),
    function_name: z.string(),
    arguments: z.record(z.string(), z.unknown()),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AtifToolCall = z.infer<typeof AtifToolCallSchema>;

export const AtifSubagentTrajectoryRefSchema = z
  .object({
    trajectory_id: z.string().optional(),
    session_id: z.string().optional(),
    trajectory_path: z.string().optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AtifSubagentTrajectoryRef = z.infer<
  typeof AtifSubagentTrajectoryRefSchema
>;

export const AtifObservationResultSchema = z
  .object({
    source_call_id: z.string().optional(),
    content: z.union([z.string(), z.array(AtifContentPartSchema)]).optional(),
    subagent_trajectory_ref: z
      .array(AtifSubagentTrajectoryRefSchema)
      .optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AtifObservationResult = z.infer<typeof AtifObservationResultSchema>;

export const AtifObservationSchema = z
  .object({
    results: z.array(AtifObservationResultSchema),
  })
  .strict();
export type AtifObservation = z.infer<typeof AtifObservationSchema>;

export const AtifMetricsSchema = z
  .object({
    prompt_tokens: z.number().int().optional(),
    completion_tokens: z.number().int().optional(),
    cached_tokens: z.number().int().optional(),
    cost_usd: z.number().optional(),
    prompt_token_ids: z.array(z.number().int()).optional(),
    completion_token_ids: z.array(z.number().int()).optional(),
    logprobs: z.array(z.number()).optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AtifMetrics = z.infer<typeof AtifMetricsSchema>;

export const AtifStepSchema = z
  .object({
    step_id: z.number().int().min(1),
    timestamp: z.string().datetime({ offset: true, local: true }).optional(),
    source: z.enum(['system', 'user', 'agent']),
    model_name: z.string().optional(),
    reasoning_effort: z.union([z.string(), z.number()]).optional(),
    message: z.union([z.string(), z.array(AtifContentPartSchema)]),
    reasoning_content: z.string().optional(),
    tool_calls: z.array(AtifToolCallSchema).optional(),
    observation: AtifObservationSchema.optional(),
    metrics: AtifMetricsSchema.optional(),
    is_copied_context: z.boolean().optional(),
    llm_call_count: z.number().int().min(0).optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AtifStep = z.infer<typeof AtifStepSchema>;

export const AtifAgentSchema = z
  .object({
    name: z.string(),
    version: z.string(),
    model_name: z.string().optional(),
    tool_definitions: z.array(z.record(z.string(), z.unknown())).optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AtifAgent = z.infer<typeof AtifAgentSchema>;

export const AtifFinalMetricsSchema = z
  .object({
    total_prompt_tokens: z.number().int().optional(),
    total_completion_tokens: z.number().int().optional(),
    total_cached_tokens: z.number().int().optional(),
    total_cost_usd: z.number().optional(),
    total_steps: z.number().int().min(0).optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type AtifFinalMetrics = z.infer<typeof AtifFinalMetricsSchema>;

const AtifTrajectoryBaseSchema = z
  .object({
    schema_version: z.literal(ATIF_SCHEMA_VERSION),
    session_id: z.string().optional(),
    trajectory_id: z.string().optional(),
    agent: AtifAgentSchema,
    steps: z.array(AtifStepSchema).min(1),
    notes: z.string().optional(),
    final_metrics: AtifFinalMetricsSchema.optional(),
    continued_trajectory_ref: z.string().optional(),
    extra: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

/** Complete ATIF v1.8 trajectory document. */
export type AtifTrajectory = z.infer<typeof AtifTrajectoryBaseSchema> & {
  subagent_trajectories?: AtifTrajectory[];
};

export const AtifTrajectorySchema: z.ZodType<AtifTrajectory> =
  AtifTrajectoryBaseSchema.extend({
    subagent_trajectories: z
      .array(z.lazy(() => AtifTrajectorySchema))
      .optional(),
  }).strict();
