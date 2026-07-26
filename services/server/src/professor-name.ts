export function cleanProfessorName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function professorNameKey(value: string): string {
  return cleanProfessorName(value).toLocaleLowerCase("en-US");
}

export function legacyProfessorName(email: string): string {
  return `Prof. ${email}`;
}
