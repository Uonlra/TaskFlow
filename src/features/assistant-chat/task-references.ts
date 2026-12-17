import { z } from "zod";

export const assistantTaskReferenceSchema = z.object({
  id: z.string(),
  title: z.string(),
  eventId: z.string().optional(),
});
export type AssistantTaskReference = z.infer<typeof assistantTaskReferenceSchema>;

export const taskReferencePattern = /\[\[task:(\d+)\]\]/g;
