const group = 'mfa-required';

// 同名仅提高前台验证要求，不能用来授予管理权限。
export function userMfaPolicy(alias) {
    return `CASE
        WHEN EXISTS (SELECT 1 FROM scim_group_members WHERE group_id = '${group}' AND user_id = ${alias}.id)
            THEN 'member'
        WHEN EXISTS (SELECT 1 FROM admins WHERE username = ${alias}.username COLLATE NOCASE)
            THEN 'admin-name'
    END`;
}

export async function retainUserMfa(db, account) {
    if (account.mfa_policy !== 'admin-name') return;
    await db.batch([
        db.prepare(`
            INSERT INTO scim_groups (id, display_name, version, created_at, updated_at)
            VALUES (?, '前台强制双重验证', 1, unixepoch(), unixepoch())
            ON CONFLICT(id) DO UPDATE SET version = version + 1, updated_at = unixepoch()
        `).bind(group),
        db.prepare('INSERT OR IGNORE INTO scim_group_members (group_id, user_id) VALUES (?, ?)')
            .bind(group, account.id),
    ]);
}
