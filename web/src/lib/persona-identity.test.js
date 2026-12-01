import { expect, test } from 'vitest';
import { personaInkForPerson, resolvePersonaPerson } from './persona-identity';

test('default names retain identity colors even when database ordering is reversed', () => {
  const people = [{ id: 1, name: 'Abby' }, { id: 2, name: 'Dom' }];
  expect(resolvePersonaPerson(people, 'you').id).toBe(2);
  expect(resolvePersonaPerson(people, 'spouse').id).toBe(1);
  expect(personaInkForPerson(2, people)).toBe('var(--persona-you)');
  expect(personaInkForPerson(1, people)).toBe('var(--persona-spouse)');
});

test('renamed members keep the same fallback identities as the provider', () => {
  const people = [{ id: 7, name: 'Ada' }, { id: 9, name: 'Mara' }];
  expect(personaInkForPerson(7, people)).toBe('var(--persona-you)');
  expect(personaInkForPerson(9, people)).toBe('var(--persona-spouse)');
});

test('shared records use household gold and unknown owners remain neutral', () => {
  expect(personaInkForPerson(null)).toBe('var(--persona-joint-solid)');
  expect(personaInkForPerson(undefined)).toBe('var(--fl-muted)');
  expect(personaInkForPerson(42, [])).toBe('var(--fl-muted)');
});
