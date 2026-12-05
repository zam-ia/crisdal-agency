export const ASSIGNMENT_ROLES = {
  lead_photo: "Fotógrafo principal", second_photo: "Segundo fotógrafo", film: "Filmmaker", assistant: "Asistente",
  photo_edit: "Editor de fotografías", video_edit: "Editor de video", coordinator: "Coordinador", other: "Otro colaborador",
} as const;
export type AssignmentRole = keyof typeof ASSIGNMENT_ROLES;
export type ProjectPerson = { id: string; name: string };
export type ProjectStaff = {
  assignments: Array<{ userId: string; name: string; role: AssignmentRole; activityId: string | null;
    location: string; instructions: string; revision: number; active: boolean }>;
  people: ProjectPerson[];
  activities: Array<{ id: string; title: string; startsAt: string }>;
};
export type AssignedProject = {
  id: string; title: string; stage: string; role: AssignmentRole; eventOn: string | null; dueOn: string | null;
  instructions: string; location: string | null; startsAt: string | null; endsAt: string | null;
  tasks: Array<{ id: string; title: string; dueOn: string | null; done: boolean }>;
};
