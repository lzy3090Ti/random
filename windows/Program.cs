using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        var silent = args.Contains("--background");
        var instanceId = $@"Local\RandomRollCall.{Environment.UserName}";
        using var showWindow = new EventWaitHandle(false, EventResetMode.AutoReset, instanceId + ".Show");
        using var instance = new Mutex(false, instanceId, out var firstInstance);
        if (!firstInstance)
        {
            if (!silent) showWindow.Set();
            return;
        }

        ApplicationConfiguration.Initialize();
        using var app = new RollCallContext(showWindow);
        if (!silent) app.OpenWindow();
        Application.Run(app);
    }
}

internal sealed class RollCallContext : ApplicationContext
{
    private const string Title = "随机点名";
    private const string AppKey = @"Software\RandomRollCall";
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string StartupValue = "RandomRollCall";
    private const string PageHost = "rollcall.local";
    private static string StartupCommand => $"\"{Environment.ProcessPath}\" --background";
    private readonly string profileDirectory = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RandomRollCall", "WebView2");
    private readonly Control dispatcher = new();
    private readonly ContextMenuStrip menu = new();
    private readonly Stream iconStream;
    private readonly Icon appIcon;
    private readonly NotifyIcon tray;
    private readonly ToolStripMenuItem startup;
    private readonly RegisteredWaitHandle activation;
    private Form? window;
    private bool exiting;

    public RollCallContext(EventWaitHandle showWindow)
    {
        iconStream = typeof(RollCallContext).Assembly.GetManifestResourceStream("App.ico")!;
        appIcon = new Icon(iconStream);
        _ = dispatcher.Handle;
        menu.Items.Add("打开随机点名", null, (_, _) => OpenWindow());
        startup = new ToolStripMenuItem("登录 Windows 时在后台启动");
        startup.Click += (_, _) => ConfigureStartup(!startup.Checked, reportError: true);
        menu.Items.Add(startup);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出", null, (_, _) => ExitThread());

        tray = new NotifyIcon
        {
            Text = Title,
            Icon = appIcon,
            ContextMenuStrip = menu,
            Visible = true,
        };
        tray.MouseClick += (_, args) =>
        {
            if (args.Button == MouseButtons.Left) OpenWindow();
        };

        using var preferences = Registry.CurrentUser.OpenSubKey(AppKey);
        var preference = preferences?.GetValue("StartOnLogin");
        if (preference is null)
        {
            ConfigureStartup(true, reportError: false);
        }
        else
        {
            using var run = Registry.CurrentUser.OpenSubKey(RunKey);
            startup.Checked = run?.GetValue(StartupValue) is string;
            if (startup.Checked && !Equals(run?.GetValue(StartupValue), StartupCommand))
                ConfigureStartup(true, reportError: false);
        }

        activation = ThreadPool.RegisterWaitForSingleObject(showWindow, (_, _) =>
        {
            try
            {
                dispatcher.BeginInvoke(new Action(OpenWindow));
            }
            catch (InvalidOperationException)
            {
                // The UI dispatcher has already shut down.
            }
        }, null, Timeout.Infinite, executeOnlyOnce: false);
    }

    private void ConfigureStartup(bool enabled, bool reportError)
    {
        try
        {
            using var run = Registry.CurrentUser.CreateSubKey(RunKey);
            using var preferences = Registry.CurrentUser.CreateSubKey(AppKey);
            if (enabled)
                run.SetValue(StartupValue, StartupCommand);
            else
                run.DeleteValue(StartupValue, throwOnMissingValue: false);
            startup.Checked = enabled;
            preferences.SetValue("StartOnLogin", enabled ? 1 : 0);
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException or System.Security.SecurityException)
        {
            if (reportError)
                MessageBox.Show("无法更新 Windows 启动项。请检查当前账户的权限。", Title);
        }
    }

    public async void OpenWindow()
    {
        if (exiting) return;
        if (window is not null)
        {
            window.Show();
            if (window.WindowState == FormWindowState.Minimized)
                window.WindowState = FormWindowState.Normal;
            window.Activate();
            return;
        }

        var form = new Form
        {
            Text = Title,
            Icon = appIcon,
            ClientSize = new Size(1000, 680),
            MinimumSize = new Size(380, 420),
            StartPosition = FormStartPosition.CenterScreen,
            AutoScaleMode = AutoScaleMode.Dpi,
            BackColor = Color.White,
        };
        window = form;
        form.FormClosing += (_, args) =>
        {
            if (args.CloseReason != CloseReason.UserClosing || exiting) return;
            args.Cancel = true;
            form.Hide();
        };
        var browser = new WebView2 { Dock = DockStyle.Fill };
        form.Controls.Add(browser);
        form.Show();

        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: profileDirectory);
            if (form.IsDisposed) return;
            await browser.EnsureCoreWebView2Async(environment);
            if (form.IsDisposed) return;

            var web = browser.CoreWebView2;
            web.SetVirtualHostNameToFolderMapping(PageHost, Path.Combine(AppContext.BaseDirectory, "www"),
                CoreWebView2HostResourceAccessKind.DenyCors);
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.IsWebMessageEnabled = false;
            web.NavigationStarting += (_, args) =>
            {
                args.Cancel = !Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) ||
                    uri.Scheme != Uri.UriSchemeHttps || uri.Host != PageHost;
            };
            web.NewWindowRequested += (_, args) => args.Handled = true;
            web.Navigate($"https://{PageHost}/index.html");
        }
        catch (Exception exception)
        {
            if (form.IsDisposed) return;
            form.Controls.Remove(browser);
            browser.Dispose();
            var missingRuntime = exception is WebView2RuntimeNotFoundException;
            var message = missingRuntime
                ? "请安装 Microsoft Edge WebView2 Runtime，然后从托盘退出并重新打开。"
                : "无法加载点名界面。请从托盘退出后重试。";
            form.Controls.Add(new Label
            {
                Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, Text = message,
            });
        }
    }

    protected override void ExitThreadCore()
    {
        exiting = true;
        window?.Dispose();
        base.ExitThreadCore();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            activation.Unregister(null);
            tray.Dispose();
            appIcon.Dispose();
            iconStream.Dispose();
            menu.Dispose();
            dispatcher.Dispose();
        }
        base.Dispose(disposing);
    }
}
