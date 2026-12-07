# Runtime transport and isolation

Deploy contracts, API and agent runtime together and restart resident runtimes.
Drain accepted work before upgrading. Keep the server JWT secret consistent
across API instances. Rotating it also rotates the Redis IPC keys and requires
restarting all resident runtimes.

Redis transport authentication and encryption protect queued data. The local
runner starts children under the API's OS user and passes database and Redis
connection sources. Assess runtime isolation at the deployment boundary.
Process or container privileges, database roles and Redis ACLs determine what
a compromised runtime can access. Verify those grants against the deployed
topology before relying on them to isolate tenants.
