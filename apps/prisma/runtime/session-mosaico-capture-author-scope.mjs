import { matchesCaptureOperation } from './session-mosaico-capture-operations.mjs';

const numericId = /^[0-9]{1,30}$/;

function validId(value) {
  return typeof value === 'string' && numericId.test(value);
}

function readVariables(url) {
  const values = url.searchParams.getAll('variables');

  if (values.length === 0) return {};

  if (values.length !== 1 || values[0].length > 16384) {
    return null;
  }

  try {
    const parsed = JSON.parse(values[0]);

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

function matchesAccount(variables, accountId) {
  return !Object.hasOwn(variables, 'userId') || variables.userId === accountId;
}

function matchesSource({ operation, sourceId, accountId, variables }) {
  if (!matchesCaptureOperation(sourceId, operation)) {
    return false;
  }

  if (sourceId === 'likes') {
    return variables.userId === accountId;
  }

  if (sourceId === 'bookmarks') {
    return true;
  }

  return variables.listId === sourceId.slice(5);
}

export function matchesAuthorScope({ url, operation, sourceId, accountId }) {
  if (!validId(accountId)) return false;

  const variables = readVariables(url);

  if (!variables) return false;

  if (!matchesAccount(variables, accountId)) {
    return false;
  }

  return matchesSource({
    operation,
    sourceId,
    accountId,
    variables,
  });
}
