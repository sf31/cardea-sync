# Open recovery issues

These safeguards are proposals. The [v1 protocol](api-v1.md) does not
provide them. Update the contract before changing client or server behavior.

## Server restore

A restored database can reuse a revision the client has already seen.
Introduce a recovery identifier that changes on restore. Check it before
uploading edits or installing a snapshot, then reconcile with local data.

**Verify** with both lower and reused revisions. Newer phone data must
survive and revoked access must stay revoked. Until then, follow the
[operator restore procedure](self-hosting.md#restore).

## Delayed retries

After the [retry window](api-v1.md#9-sync), replaying an edit whose response
was lost can overwrite a later change. Distinguish never-sent work from
uncertain delivery and compare the latter with current household data.

**Verify** by dropping an acknowledgement, changing the same field on
another device and reconnecting after the window expires.

## Device limit

A full device list can lock out a household that has lost all linked
devices and cannot reset its password by email. Design a password-confirmed
way to replace a device without requiring a free slot.

**Verify** on a server without SMTP. Fill every slot, lose access to all
sessions and test both account recovery and account deletion.
