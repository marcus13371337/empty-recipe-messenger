import { connectorAccounts, type JobContext } from "@empty/module-sdk";
import { CONNECTOR, SERVICE } from "./messenger";

const everyStdio = connectorAccounts({ transport: "stdio" });

export const accounts = async (context: JobContext) =>
  (await everyStdio(context))
    .filter(({ connector }) => connector.name === CONNECTOR)
    .map((account) => ({ ...account, title: SERVICE }));
