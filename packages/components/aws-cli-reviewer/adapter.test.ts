import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildAwsReviewCard,
  deriveRollbackCommand,
  MockAwsAdapter,
  validateAwsAction,
} from './adapter.js';

test('validateAwsAction allows listed operations and rejects unsafe inputs', () => {
  assert.doesNotThrow(() =>
    validateAwsAction({
      service: 'ec2',
      operation: 'stop-instances',
      resourceId: 'i-0abc1234',
      region: 'ap-northeast-2',
      params: {},
    }),
  );

  // 비허용 작업 차단
  assert.throws(
    () =>
      validateAwsAction({
        service: 'ec2',
        operation: 'run-instances; rm -rf /',
        resourceId: 'i-1',
        region: 'ap-northeast-2',
        params: {},
      }),
    /허용되지 않는 AWS 작업/,
  );

  // 리소스 ID 메타문자 차단
  assert.throws(
    () =>
      validateAwsAction({
        service: 'ec2',
        operation: 'stop-instances',
        resourceId: 'i-1 $(whoami)',
        region: 'ap-northeast-2',
        params: {},
      }),
    /허용되지 않는 리소스 ID/,
  );
});

test('deriveRollbackCommand maps reversible ops and marks deletes unavailable', () => {
  const stop = deriveRollbackCommand({
    service: 'ec2',
    operation: 'stop-instances',
    resourceId: 'i-123',
    region: 'ap-northeast-2',
    params: {},
  });
  assert.equal(stop.provenance, 'derived');
  assert.ok(stop.value?.includes('start-instances'));

  const iam = deriveRollbackCommand({
    service: 'iam',
    operation: 'attach-role-policy',
    resourceId: 'admin-role',
    region: 'us-east-1',
    params: { policyArn: 'arn:aws:iam::aws:policy/ReadOnlyAccess' },
  });
  assert.equal(iam.provenance, 'derived');
  assert.ok(iam.value?.includes('detach-role-policy'));

  const term = deriveRollbackCommand({
    service: 'ec2',
    operation: 'terminate-instances',
    resourceId: 'i-123',
    region: 'ap-northeast-2',
    params: {},
  });
  assert.equal(term.provenance, 'unavailable');
  assert.equal(term.value, null);
});

test('buildAwsReviewCard distinguishes verified dry-run vs mock provenance', async () => {
  const req = {
    service: 'ec2' as const,
    operation: 'terminate-instances',
    resourceId: 'i-999',
    region: 'ap-northeast-2',
    params: {},
  };
  const mockDryRun = await new MockAwsAdapter().dryRun(req);
  const mockCard = buildAwsReviewCard(req, mockDryRun);
  assert.equal(mockCard.risk.level, 'critical');
  assert.equal(mockCard.sideEffects.provenance, 'derived');

  const verifiedCard = buildAwsReviewCard(req, {
    ...mockDryRun,
    verified: true,
    sourceLabel: 'aws ec2 --dry-run',
    costProvenance: 'verified',
    monthlyCostDelta: '-$42/mo',
  });
  assert.equal(verifiedCard.sideEffects.provenance, 'verified');
  assert.equal(verifiedCard.costEstimate?.provenance, 'verified');
  assert.equal(verifiedCard.costEstimate?.value, '-$42/mo');
});
