/**
 * Unit tests for argument validation (guards against argument injection into docker/az)
 */

import { describe, it, expect } from 'vitest';
import {
  assertAcrName,
  assertAzureDevOpsName,
  assertContainerName,
  assertEnvironmentList,
  assertImageName,
  assertImageRepository,
  assertImageTag,
  assertIsoTimestamp,
  assertNotOption,
  assertPlatform,
  assertPort,
  assertTriggeredBy,
} from '../../lib/core/validation.js';

describe('validation', () => {
  describe('assertAcrName', () => {
    it.each(['myregistry', 'Contoso01'])('accepts %s', (v) => {
      expect(() => assertAcrName(v)).not.toThrow();
    });
    it.each(['abc', '-myregistry', 'my-registry', 'my.registry', 'a'.repeat(51)])(
      'rejects %j',
      (v) => {
        expect(() => assertAcrName(v)).toThrow(/Invalid acrName/);
      },
    );
  });

  describe('assertImageRepository', () => {
    it.each(['app', 'capabilities/app-api', 'team/sub_group/app.web', 'a/b__c'])(
      'accepts %s',
      (v) => {
        expect(() => assertImageRepository(v)).not.toThrow();
      },
    );
    it.each(['-app', '--privileged', 'App', 'app/', '/app', 'app//x', 'app:tag', 'a b', ''])(
      'rejects %j',
      (v) => {
        expect(() => assertImageRepository(v)).toThrow(/Invalid imageNamespace/);
      },
    );
  });

  describe('assertImageTag', () => {
    it.each(['1.2.3', 'v1.2.3', '0.0.1-beta.abc1234', 'v1.0.0-dirty-s3k2', '_x'])(
      'accepts %s',
      (v) => {
        expect(() => assertImageTag(v)).not.toThrow();
      },
    );
    it.each(['-rm', '.hidden', '1.0.0+build', 'a/b', 'a b', '', 'x'.repeat(129)])(
      'rejects %j',
      (v) => {
        expect(() => assertImageTag(v)).toThrow(/Invalid deployment version/);
      },
    );
  });

  describe('assertContainerName', () => {
    it.each(['api-local', 'worker_1', 'a.b'])('accepts %s', (v) => {
      expect(() => assertContainerName(v)).not.toThrow();
    });
    it.each(['-api', '--rm', 'a b', 'a/b', ''])('rejects %j', (v) => {
      expect(() => assertContainerName(v)).toThrow(/Invalid containerName/);
    });
  });

  describe('assertPlatform', () => {
    it.each(['linux/amd64', 'linux/arm64/v8', 'linux/amd64,linux/arm64', 'local'])(
      'accepts %s',
      (v) => {
        expect(() => assertPlatform(v)).not.toThrow();
      },
    );
    it.each([
      '--push',
      'linux',
      'linux/amd64 --push',
      'linux/amd64,',
      'local,linux/amd64',
      'LOCAL',
    ])('rejects %j', (v) => {
      expect(() => assertPlatform(v)).toThrow(/Invalid --platform/);
    });
  });

  describe('assertPort', () => {
    it.each([1, 8080, '8081', 65535])('accepts %j', (v) => {
      expect(() => assertPort(v)).not.toThrow();
    });
    it.each([
      0,
      65536,
      '80:80',
      '0.0.0.0:80',
      'abc',
      1.5,
      '0x50',
      '1e2',
      ' 80 ',
      '',
      '065536',
      true,
      null,
      NaN,
    ])('rejects %j', (v) => {
      expect(() => assertPort(v)).toThrow(/Invalid port/);
    });
  });

  describe('assertNotOption', () => {
    it.each(['src/Api', '.', 'Dockerfile', 'reg.azurecr.io/app:1.0.0'])('accepts %s', (v) => {
      expect(() => assertNotOption(v, 'context')).not.toThrow();
    });
    it.each(['-f', '--build-arg=X', '', 'a\nb', 'a\u0000b'])('rejects %j', (v) => {
      expect(() => assertNotOption(v, 'context')).toThrow(/Invalid context/);
    });
  });

  describe('assertImageName', () => {
    it.each([
      'app',
      'capabilities/app-api',
      'localhost/app',
      'localhost:5000/app',
      'ghcr.io/org/app',
      'registry.example.com:443/team/app',
      'myregistry.azurecr.io/capabilities/app-api',
    ])('accepts %s', (v) => {
      expect(() => assertImageName(v)).not.toThrow();
    });
    it.each([
      '-app',
      '--privileged',
      'App',
      'ghcr.io/Org/app',
      'ghcr.io/',
      'localhost:abc/app',
      'localhost:123456/app',
      '-host.io/app',
      'host..io/app',
      'host.io:5000',
      'host.io/app:tag',
      'a b/app',
      '',
    ])('rejects %j', (v) => {
      expect(() => assertImageName(v)).toThrow(/Invalid imageNamespace/);
    });
  });

  describe('assertAzureDevOpsName', () => {
    it.each(['contoso', 'My Project', 'team.project_2', 'a-b'])('accepts %s', (v) => {
      expect(() => assertAzureDevOpsName(v, 'project')).not.toThrow();
    });
    it.each(['.', '..', '', '-x', ' x', 'a/b', 'a?b', 'a#b', 'a%2F', 'a\nb'])('rejects %j', (v) => {
      expect(() => assertAzureDevOpsName(v, 'project')).toThrow(/Invalid project/);
    });
  });

  describe('assertEnvironmentList', () => {
    it.each(['dev', 'dev,test', 'dev_1,prod-eu'])('accepts %s', (v) => {
      expect(() => assertEnvironmentList(v)).not.toThrow();
    });
    it.each(['', 'dev,', ',dev', 'dev,,test', 'dev test', 'dev;rm', '$(whoami)', "dev'"])(
      'rejects %j',
      (v) => {
        expect(() => assertEnvironmentList(v)).toThrow(/Invalid --deployed-environments/);
      },
    );
  });

  describe('assertTriggeredBy', () => {
    it.each(['local', 'workflow', 'none', 'Jane Doe', 'jane.doe@example.com', 'x'.repeat(100)])(
      'accepts %s',
      (v) => {
        expect(() => assertTriggeredBy(v)).not.toThrow();
      },
    );
    it.each(['', 'x'.repeat(101), '$(whoami)', 'a;b', 'a`b`', "o'brien", 'a\nb'])(
      'rejects %j',
      (v) => {
        expect(() => assertTriggeredBy(v)).toThrow(/Invalid --triggered-by/);
      },
    );
  });

  describe('assertIsoTimestamp', () => {
    it.each([
      'none',
      '2026-01-31',
      '2026-01-31T12:00Z',
      '2026-01-31T12:00:00Z',
      '2026-01-31T12:00:00.123Z',
      '2026-01-31T12:00:00+01:00',
    ])('accepts %s', (v) => {
      expect(() => assertIsoTimestamp(v)).not.toThrow();
    });
    it.each([
      '',
      'now',
      '2026-13-45',
      '31/01/2026',
      'Jan 31 2026',
      '2026-01-31T12:00:00Z; rm -rf /',
      '2026-01-31 12:00:00',
    ])('rejects %j', (v) => {
      expect(() => assertIsoTimestamp(v)).toThrow(/Invalid --deployment-timestamp/);
    });
  });
});
