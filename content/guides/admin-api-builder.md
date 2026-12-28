Open [API Builder](/admin/settings/api-builder) in System Settings to send employee data from AI-HR to another system your organisation uses, such as a directory, an access-card system or a benefits provider. You choose the employees and fields, the receiver's address and how AI-HR signs in to it. A second person approves every version before any real employee data is sent. In this first release a run starts only when someone chooses Run now.

## Who can use it

API Builder has three permissions, each granted for chosen companies in [Roles and User Groups](/admin/users/access):

- **See API Builder** opens the screens and shows the connections, actions and runs of those companies.
- **Set up and run API Builder** adds, changes, tests, pauses and runs them. It needs See API Builder too.
- **Approve API Builder actions** approves or rejects a version. It needs See API Builder too.

System administrators and HR administrators have all three permissions from the start: System administrators for every company, HR administrators for the companies their role covers. Whoever manages Roles and User Groups (System administrators by default) can give them to other roles, take them away from the HR administrators role, or deny them to one person. Having all three never lets anyone approve their own change: the approver is always a second person. A connection or an action that lists several companies needs the permission in every one of them, and you see it only when you can see API Builder in all of them.

## Connections: where the data goes

A connection is one receiving system. Open [Connections](/admin/settings/api-builder/connections) and choose [New connection](/admin/settings/api-builder/connections/new). Enter:

- the receiver's address. It must start with https://, use port 443 or 8443, and reach a public internet address. AI-HR refuses private and local network addresses and its own address, and checks this again on every send;
- the receiver's legal name, its country and the purpose of sending, which are shown to the approver;
- how AI-HR signs in: no sign-in, a fixed key sent in a header, a user name and password, an OAuth 2 client-credentials token, or a custom token request.

Passwords, keys and client secrets are stored encrypted and are never shown again, not even to you. To change one, enter a new value; leave the box empty to keep the current one. A new value is used for real employee data only after the action is approved again; until then Run now keeps signing in with the value that was approved. If you change the receiver's address, the token address or the sign-in method, enter the secrets again: a saved secret is never sent to a changed address. Test token checks a token sign-in without sending employee data. A connection that no action uses can be archived.

If the page says secret storage is switched off, this installation has no secret key set and connections with secrets cannot be saved. Ask your operator. If the installation's secret key is ever replaced, the saved secrets must be entered again.

## API actions: what is sent

An action is one sending job. Choose [New API action](/admin/settings/api-builder/new) and set:

- the companies whose employees are sent, and whether to send current employees only or current employees and leavers;
- the connection;
- the fields to send. You can choose only fields you are allowed to read in every chosen company. Give each field the name the receiver expects. Fields marked sensitive are shown to the approver;
- the method (POST or PUT), the path after the connection's address and any extra headers;
- the body shape: an envelope with the run's details and a list of records, or a plain list of records;
- the batch size, from 1 to 1,000 records (500 by default). A batch is also split to stay under 5 MB.

Every record carries a `recordId` that stays the same for the same employee in this action, so the receiver can match updates. It is not the Employee ID, and another action gives the same employee a different one.

The action's page shows a preview built from made-up values. **Send test** sends three made-up employees, marked as a test, to the current version through the real address and sign-in. No real employee data is read.

## Approval by a second person

Choose Request approval on the action. Another person with Approve API Builder actions in every company of the action approves or rejects it; a rejection needs a reason. The person who requested approval and the people who wrote that version of the action and of its connection cannot approve it, so a small team may need a third person.

Any change to the action makes a new version, and Run now keeps sending the approved version until the new one is approved. A change to the connection, including a replaced secret, also needs a new approval of each action that uses it. If the connection changes while a request is waiting, the request can no longer be approved: withdraw it and request it again so the approver sees the new connection. The person who requested approval can withdraw it.

## Run now, pause and run history

**Run now** sends the approved version to its connection. The run happens in the background as the person who chose it, so that person must still have Set up and run API Builder and be able to read every chosen field. Only one run of an action can be in progress at a time. **Pause** stops Run now until someone chooses Resume.

Each batch has its own delivery ID, sent in the `X-Delivery-Id` header and, in an envelope, as `deliveryId`, so the receiver can recognise a batch it has already received. A run stops at the first batch the receiver does not accept. Batches already accepted stay accepted, and the run is shown as partial.

[Run history](/admin/settings/api-builder/runs) lists every run and test, newest first. A run's page shows each batch, its delivery ID, the receiver's reply code and the step that failed: access, reading the data, signing in or sending. While a run is in progress its batches are held encrypted, and they are deleted when the run ends, or after 24 hours at the latest: the history keeps counts and codes, never employee data or the receiver's reply text.
