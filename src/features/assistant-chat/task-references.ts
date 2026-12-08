export type AssistantTaskReference = {
  id: string;
  title: string;
};

export const taskReferencePattern = /\[\[task:(\d+)\]\]/g;
