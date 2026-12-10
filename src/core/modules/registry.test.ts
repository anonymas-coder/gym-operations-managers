import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getIndustryModule,
  listFutureIndustryPlaceholders,
  listRegisteredModules,
  registerIndustryModule,
} from './registry';

test('industry module registry registers and retrieves gym module cleanly', () => {
  registerIndustryModule({
    id: 'gym',
    displayName: 'Gym & Fitness Studio',
    tagline: 'Memberships, billing, attendance, trainers, and reports.',
    isAvailableInCurrentRelease: true,
    navigation: [
      {
        id: 'overview',
        label: 'Overview',
        section: 'analytics',
        iconName: 'layout-dashboard',
        description: 'Executive summary',
        status: 'foundation',
      },
    ],
  });

  const gym = getIndustryModule('gym');
  assert.ok(gym);
  assert.equal(gym.id, 'gym');
  assert.equal(gym.isAvailableInCurrentRelease, true);
  assert.ok(listRegisteredModules().length >= 1);
});

test('future industry placeholders list planned multi-industry targets', () => {
  const future = listFutureIndustryPlaceholders();
  const ids = future.map((item) => item.id);
  assert.deepEqual(ids, ['restaurant', 'retail', 'school', 'mess', 'hostel']);
});
