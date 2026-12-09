import Image from 'next/image';
import { redirect } from 'next/navigation';

import { auth } from '../../auth';
import { LoginForm } from './login-form';
import mark from '../icon.png';

export default async function LoginPage() {
  const session = await auth();
  if (session?.user?.id) redirect('/projects');

  return (
    <main className="grid min-h-screen place-items-center bg-background px-5">
      <section className="w-full max-w-sm space-y-8" aria-labelledby="login-heading">
        <header className="space-y-4">
          <Image src={mark} alt="Captor" width={44} height={44} priority />
          <h1 id="login-heading" className="text-2xl font-semibold tracking-tight">
            Sign in to Captor
          </h1>
        </header>
        <LoginForm />
      </section>
    </main>
  );
}
