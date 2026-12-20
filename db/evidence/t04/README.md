# T04: checkout rollback

From the repository root, with migrations applied and backend packages installed:

```bash
bash db/evidence/t04/rollback-demo lab
bash db/evidence/t04/rollback-demo full
```

The script uses `DB102_USER` / `DB102_PASSWORD` (defaults `db102` / `db102`) and optional `DB102_HOST` / `DB102_PORT`. It starts its own API on a random loopback port. It creates two temporary tenants, one store and product per tenant, and a shopper. It adds two units per product, then reduces the second product's stock to one. The real checkout endpoint returns 409. The baseline is taken after the deliberate stock reduction, so both stored stock values must stay exactly the same.

The second run restores both product stocks and injects `SIGNAL SQLSTATE '45000'` on the checkout connection immediately before the second order INSERT. The same transaction has already written the first order, items and payment, which the script reads and prints before the fault. A third run injects the error after cart deletion, before commit, and proves both orders and the deletion are rolled back. Both requests return 500 and the committed data must match the baseline exactly. The script also compares cart contents and customer links and removes its own fixtures in `finally`. InnoDB auto-increment gaps can remain after rollback, as expected. Results are written only after all assertions and cleanup succeed.
