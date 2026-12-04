// 「提醒」用的活動紀錄：有人完成、認領、分配任務，或新增日程時，記一筆。
import crypto from 'node:crypto';

const MAX = 300; // 只保留最近 300 筆

/** 比對修改前後，回傳要記錄的活動（可能沒有） */
export function describeChange(col, before, after, actor) {
  const base = { actor, refCol: col, refId: after.id, title: after.title };
  const out = [];
  if (col === 'tasks') {
    if (!before) {
      out.push({ ...base, type: 'task_new', target: after.assignee || '' });
    } else {
      if (after.status === '已完成' && before.status !== '已完成') out.push({ ...base, type: 'task_done', target: '' });
      if (after.assignee !== before.assignee) {
        if (!after.assignee) out.push({ ...base, type: 'task_unassign', target: before.assignee });
        else if (after.assignee === actor) out.push({ ...base, type: 'task_claim', target: '' });
        else out.push({ ...base, type: 'task_assign', target: after.assignee });
      }
    }
  }
  if (col === 'events' && !before) out.push({ ...base, type: 'event_new', target: '' });
  return out;
}

export function record(db, entries, now) {
  if (!entries.length) return [];
  db.activity ||= [];
  const added = entries.map((e) => ({ id: crypto.randomUUID().slice(0, 12), ...e, createdAt: now }));
  db.activity.push(...added);
  if (db.activity.length > MAX) db.activity.splice(0, db.activity.length - MAX);
  return added;
}
