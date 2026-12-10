---
'@immeodk/pr-signoff': patch
---

Azure DevOps authentication no longer changes your active Azure CLI subscription. pr-signoff now requests the token with `az account get-access-token --tenant <azureDevOps.tenantId>` directly instead of first comparing the active account's tenant and running `az login --tenant` on a mismatch. It only logs in when that request fails because you aren't signed in to the tenant (or interaction such as MFA is required), and then switches the Azure CLI back to the subscription that was active before. If switching back fails, it prints a warning with the `az account set` command to run.
