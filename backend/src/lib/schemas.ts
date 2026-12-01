/** Zod schemas shared by the ingest, review, and export routes. */

import { z } from 'zod';
import { CATEGORIES, DISTANCE_SOURCES, REVIEW_STATUSES, TRIGGER_SOURCES } from '../types';

export const categorySchema = z.enum(CATEGORIES);
export const reviewStatusSchema = z.enum(REVIEW_STATUSES);
export const distanceSourceSchema = z.enum(DISTANCE_SOURCES);
export const triggerSourceSchema = z.enum(TRIGGER_SOURCES);

/** ISO 8601 timestamp with an explicit UTC designator or offset. */
export const isoDateTimeSchema = z.iso.datetime({ offset: true });

export interface ValidationIssue {
  path: string;
  message: string;
}

export function formatZodIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join('.'),
    message: issue.message,
  }));
}
