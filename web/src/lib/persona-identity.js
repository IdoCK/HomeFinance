export const PERSONA_NAMES = { you: 'Dom', spouse: 'Abby' };

export function resolvePersonaPerson(people = [], key) {
  return people.find(person => person.name === PERSONA_NAMES[key])
    ?? people[key === 'you' ? 0 : 1];
}

export function personaInkForPerson(personId, people = []) {
  if (personId === null) return 'var(--persona-joint-solid)';
  if (personId === undefined) return 'var(--fl-muted)';
  if (personId === resolvePersonaPerson(people, 'you')?.id) return 'var(--persona-you)';
  if (personId === resolvePersonaPerson(people, 'spouse')?.id) return 'var(--persona-spouse)';
  return 'var(--fl-muted)';
}
