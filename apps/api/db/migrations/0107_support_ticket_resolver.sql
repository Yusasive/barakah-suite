-- 0107_support_ticket_resolver.sql
-- Staff Performance credited a ticket only to whoever it was assigned to, so a member who replied to and resolved an
-- unassigned ticket got nothing, and the response time was never recorded. A ticket now records who resolved it, and
-- the API stamps the first staff reply and claims an unassigned ticket for the member who works it.

ALTER TABLE support_tickets
  ADD COLUMN IF NOT EXISTS resolved_by UUID REFERENCES platform_users(id);

-- who resolved the tickets already closed: the last staff member who set it to resolved or closed (from the audit trail)
UPDATE support_tickets t
   SET resolved_by = (
         SELECT a.staff_id FROM platform_audit a
          WHERE a.entity_type = 'support_ticket' AND a.entity_id = t.id::text
            AND a.action = 'support.ticket_updated'
            AND (a.summary LIKE '%status=resolved%' OR a.summary LIKE '%status=closed%')
          ORDER BY a.at DESC LIMIT 1)
 WHERE t.resolved_by IS NULL AND t.status IN ('resolved', 'closed');

-- the first reply a customer saw, for tickets answered before it was recorded
UPDATE support_tickets t
   SET first_responded_at = m.first_at
  FROM (
    SELECT ticket_id, MIN(created_at) AS first_at FROM support_ticket_messages
     WHERE sender_type = 'staff' AND NOT is_internal
     GROUP BY ticket_id
  ) m
 WHERE m.ticket_id = t.id AND t.first_responded_at IS NULL;

-- a ticket someone resolved or answered but nobody was assigned to is theirs
UPDATE support_tickets SET assigned_to = resolved_by WHERE assigned_to IS NULL AND resolved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS support_tickets_resolved_by_idx ON support_tickets (resolved_by, resolved_at);
