# Rackpilot
Rackpilot is a centralized web dashboard for monitoring and managing Linux servers.

Servers are connected over SSH, giving administrators a clear view of availability, resource usage and active alerts. From the same interface, users can run jobs, access terminals and update connected servers. Rackpilot also provides role-based access for multiple users and an optional AI assistant for server insights.

## Assign servers to users

Open the administrator menu and choose **Accounts**. Create a member or select an existing one. Under **Server access**, choose **Selected servers only** and check each server the member should see. An assigned server starts with read access to status, hardware and job names. Grant additional permissions separately for each server.

- **Job logs** allows reading output. **Run and stop jobs** includes logs and allows arbitrary commands as the worker service account.
- **Storage and drives** allows changing storage settings and attaching drives.
- **Host SSH** gives full access as the linked SSH login, including command execution and changing the saved login. Shell commands can perform actions beyond dashboard permissions.
- **Rename** changes the shared display name. **Remove** unlinks the server for everyone.

Saving changes ends the member's sessions and closes their dashboard terminals. Already started jobs can continue. Assignments follow the worker identity. A replacement worker with a new identity needs a new assignment.

New accounts in the dashboard default to no assigned servers. Existing fleet-wide accounts keep access to **All current and future servers** until you change their scope. Provisioning and fleet updates require fleet-wide permissions. The AI assistant permission applies to the account.