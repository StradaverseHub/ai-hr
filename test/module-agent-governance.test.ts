import { describe, expect, it } from 'vitest';
import { MODULE_CATALOG } from '../packs/catalog';
import { AGENT_MODULE_CODES, MODULE_AGENT_EXCLUSIONS, isAgentExcludedModule, isAgentModuleCode, moduleAgentCoverage } from '../lib/ai/module-agents';
// WP11: the test-only improvement model (lib/ai/module-agent-improvement.ts) and orchestrator
// (core/module-agent-orchestrator.ts) were deleted. Plan capture is tested through the production owner;
// promotion governance is tested against the live owner in test/wp11-learning-loop.test.ts.
import { captureTypedModulePlan } from '../lib/ai/module-agent-routing';
describe('canonical module binding and bounded orchestration', () => {
  it('explicitly binds every current catalogue module and refuses future implicit support', () => {
    expect(new Set(AGENT_MODULE_CODES).size).toBe(21);
    expect(moduleAgentCoverage(MODULE_CATALOG).filter(row => row.capability === null && !('excluded' in row))).toEqual([]);
    // Owner decision 2026-12-18: the no-AI-agent list is exact, catalogued, and never overlaps a read binding.
    expect([...MODULE_AGENT_EXCLUSIONS]).toEqual(['support_tickets']);
    for (const code of MODULE_AGENT_EXCLUSIONS) {
      expect(MODULE_CATALOG.some(row => row.code === code)).toBe(true);
      expect(isAgentModuleCode(code)).toBe(false);
    }
    expect(moduleAgentCoverage(MODULE_CATALOG).filter(row => 'excluded' in row)).toEqual([{ code: 'support_tickets', capability: null, excluded: true }]);
    expect(AGENT_MODULE_CODES.some(code => isAgentExcludedModule(code))).toBe(false);
    expect(moduleAgentCoverage([{ code: 'future-module' }])).toEqual([{ code: 'future-module', capability: null }]);
    expect(isAgentModuleCode('future-module')).toBe(false);
  });
  it('captures plans without accepting posted subjects, duplicates or unbounded fanout', () => {
    const modules = ['leave', 'claims'];
    const captured = captureTypedModulePlan({ version: 1, modules });
    modules[0] = 'payroll';
    expect(captured.modules).toEqual(['leave', 'claims']);
    for (const value of [{ version: 1, modules: ['leave', 'leave'] },
      { version: 1, modules: ['leave'], employeeId: 'other' },
      { version: 1, modules: ['future-module'] }, { version: 1, modules: [...AGENT_MODULE_CODES] }]) {
      expect(() => captureTypedModulePlan(value)).toThrow();
    }
  });
});
