import type { Role } from '@coveworker/shared';

export interface RoleVisual {
  avatarKey: string;
  accentColor: string;
  fallbackName: string;
}

const PRESET_ROLE_VISUALS: Record<string, RoleVisual> = {
  'role-pmo': { avatarKey: 'pmo', accentColor: '#334155', fallbackName: '总控' },
  'role-idea-king': { avatarKey: 'idea', accentColor: '#475569', fallbackName: '方案顾问' },
  'role-idea': { avatarKey: 'idea', accentColor: '#475569', fallbackName: '方案顾问' },
  'role-frontend': { avatarKey: 'frontend', accentColor: '#1e293b', fallbackName: '界面工程' },
  'role-backend': { avatarKey: 'backend', accentColor: '#0f172a', fallbackName: '后端工程' },
  'role-reviewer': { avatarKey: 'reviewer', accentColor: '#334155', fallbackName: '代码审查' },
  'role-tester': { avatarKey: 'tester', accentColor: '#475569', fallbackName: '测试验证' },
  'role-copywriter': { avatarKey: 'copywriter', accentColor: '#64748b', fallbackName: '文档与表达' },
  'role-researcher': { avatarKey: 'researcher', accentColor: '#475569', fallbackName: '技术调研' },
  'role-checker': { avatarKey: 'checker', accentColor: '#64748b', fallbackName: '事实核查' },
};

export function resolveRoleVisual(
  roleId: string | null | undefined,
  roles?: Role[]
): RoleVisual {
  if (roleId && roles?.length) {
    const matched = roles.find((r) => r.id === roleId);
    if (matched) {
      return {
        avatarKey: matched.avatarKey,
        accentColor: matched.accentColor,
        fallbackName: matched.name,
      };
    }
  }
  if (roleId && PRESET_ROLE_VISUALS[roleId]) {
    return PRESET_ROLE_VISUALS[roleId];
  }
  return {
    avatarKey: 'backend',
    accentColor: '#334155',
    fallbackName: 'Agent',
  };
}
