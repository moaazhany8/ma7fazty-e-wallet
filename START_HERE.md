# MA7fazty — easiest Windows start

1. Make sure XAMPP MySQL is running.
2. Double-click `START_HERE_WINDOWS.bat`.
3. The first run creates `.env` and opens it in Notepad. Set the working MySQL URL, save, and close Notepad.
4. Double-click `START_HERE_WINDOWS.bat` again. It installs dependencies, applies migrations, starts the server, and opens the browser.
5. Open `http://localhost:3000` if the browser does not open automatically.

For XAMPP with an empty root password, use:

```env
DATABASE_URL=mysql://root:@127.0.0.1:3306/ma7fazty
```

For a password-protected root account, use:

```env
DATABASE_URL=mysql://root:YOUR_PASSWORD@127.0.0.1:3306/ma7fazty
```

The project uses `cross-env`, so `pnpm dev` works on Windows. To stop the server, close the `MA7fazty Server` window or press `Ctrl+C` there.

## Verification

```powershell
pnpm check
pnpm test
pnpm build
```

The included `security-evidence/zap-final.html` is the OWASP ZAP production-mode scan report. It is an unauthenticated local baseline scan; authenticated production/provider testing remains a deployment-stage requirement.
