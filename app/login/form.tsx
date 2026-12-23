"use client";

import { useActionState } from "react";
import { logInAction, signUpAction } from "../actions.ts";

export function LoginForm() {
  const [login, logIn, loggingIn] = useActionState(logInAction, {});
  const [signup, signUp, signingUp] = useActionState(signUpAction, {});
  return (
    <>
      <form action={logIn}>
        <h2>Log in</h2>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {login.error && <p role="alert" className="error">{login.error}</p>}
        <button disabled={loggingIn}>Log in</button>
      </form>
      <form action={signUp}>
        <h2>New here? Sign up</h2>
        <label>
          Email
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password (at least 8 characters)
          <input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={200} required />
        </label>
        {signup.error && <p role="alert" className="error">{signup.error}</p>}
        <button disabled={signingUp}>Sign up</button>
      </form>
    </>
  );
}
