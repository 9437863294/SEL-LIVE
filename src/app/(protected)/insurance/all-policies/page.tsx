import { redirect } from 'next/navigation';

/** An early landing page of cards, with a dead "Vehicle Insurance" one. `/insurance` does its job now. */
export default function AllPoliciesPage() {
  redirect('/insurance');
}
