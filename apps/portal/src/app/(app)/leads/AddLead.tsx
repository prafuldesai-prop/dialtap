"use client";
import { submitKeeping } from "@/lib/form";
import { PlaceFields } from "@/components/PlaceFields";
import { useActionState, useState, startTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, Callout, Dialog, Flex, Grid, Select, TextArea, TextField } from "@radix-ui/themes";
import { Plus, WarningCircle } from "@phosphor-icons/react";
import { addLead } from "./actions";
import type { Rep } from "./LeadsClient";

export function AddLead({ reps }: { reps: Rep[] }) {
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) setRound((r) => r + 1); }}>
      <Dialog.Trigger><Button><Plus size={16} /> Add lead</Button></Dialog.Trigger>
      <Dialog.Content maxWidth="560px">
        <Dialog.Title>Add a lead</Dialog.Title>
        <AddLeadForm key={round} reps={reps} onDone={() => setOpen(false)} />
      </Dialog.Content>
    </Dialog.Root>
  );
}

function AddLeadForm({ reps, onDone }: { reps: Rep[]; onDone: () => void }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(async (s: Awaited<ReturnType<typeof addLead>>, f: FormData) => {
    const r = await addLead(s, f);
    if (r?.ok) { router.refresh(); onDone(); }
    return r;
  }, null);
  return (
    <form onSubmit={submitKeeping(action, startTransition)}>
      <Flex direction="column" gap="3" mt="3">
        {state?.error && <Callout.Root color="red" size="1"><Callout.Icon><WarningCircle /></Callout.Icon><Callout.Text>{state.error}</Callout.Text></Callout.Root>}
        <Grid columns={{ initial: "1", sm: "2" }} gap="3">
          <div className="field"><label htmlFor="al-name">Name</label><TextField.Root id="al-name" name="name" required /></div>
          <div className="field"><label htmlFor="al-phone">Phone</label><TextField.Root id="al-phone" name="phone" type="tel" /></div>
          <div className="field"><label htmlFor="al-company">Company</label><TextField.Root id="al-company" name="company" /></div>
          <PlaceFields idPrefix="al" withZone={false} />
          <div className="field"><label htmlFor="al-city">City</label><TextField.Root id="al-city" name="city" /></div>
          <div className="field"><label htmlFor="al-email">Email</label><TextField.Root id="al-email" name="email" type="email" /></div>
          <div className="field"><label htmlFor="al-source">Source</label><TextField.Root id="al-source" name="source" /></div>
        </Grid>
        <div className="field"><label htmlFor="al-notes">Notes</label><TextArea id="al-notes" name="notes" rows={2} /></div>
        <div className="field">
          <label htmlFor="al-owner">Owner</label>
          <Select.Root name="owner_id" defaultValue="none">
            <Select.Trigger id="al-owner" />
            <Select.Content>
              <Select.Item value="none">Unassigned</Select.Item>
              {reps.map((r) => <Select.Item key={r.id} value={r.id}>{r.name}</Select.Item>)}
            </Select.Content>
          </Select.Root>
        </div>
        <Flex justify="end" gap="2" mt="2">
          <Dialog.Close><Button type="button" variant="soft" color="gray">Cancel</Button></Dialog.Close>
          <Button type="submit" loading={pending}>Add lead</Button>
        </Flex>
      </Flex>
    </form>
  );
}
