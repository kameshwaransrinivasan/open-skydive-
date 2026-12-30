// A small window with known controls. Tests drive it with the real mouse and keyboard and read back what happened.
// State is written to the file named by the first argument after every change.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

class Fixture : Form
{
    readonly string log; readonly Dictionary<string, object> state = new Dictionary<string, object>();
    int applied, doubles, rights, sends; Point dragFrom; bool dragging;
    void Save(string k, object v) { state[k] = v; var tmp = log + ".tmp"; File.WriteAllText(tmp, new JavaScriptSerializer().Serialize(state), new UTF8Encoding(false)); if (File.Exists(log)) File.Replace(tmp, log, null); else File.Move(tmp, log); }

    Fixture(string path, string title)
    {
        log = path; Text = title; ClientSize = new Size(560, 430); StartPosition = FormStartPosition.Manual; Location = new Point(120, 160); TopMost = true;
        Font = new Font("Segoe UI", 10); BackColor = Color.White;
        var nameLabel = new Label { Text = "Name", Location = new Point(20, 22), AutoSize = true };
        var name = new TextBox { Name = "name", AccessibleName = "Name", Location = new Point(110, 18), Width = 250 }; name.TextChanged += (s, e) => Save("name", name.Text);
        var passLabel = new Label { Text = "Password", Location = new Point(20, 62), AutoSize = true };
        var pass = new TextBox { Name = "password", AccessibleName = "Password", Location = new Point(110, 58), Width = 250, UseSystemPasswordChar = true, Text = "fixture-secret-7731" }; pass.TextChanged += (s, e) => Save("passwordChanged", true);
        var apply = new Button { Name = "apply", Text = "Apply", Location = new Point(380, 16), Size = new Size(150, 34) }; apply.Click += (s, e) => Save("applied", ++applied);
        var send = new Button { Name = "send", Text = "Send message", Location = new Point(380, 56), Size = new Size(150, 34) }; send.Click += (s, e) => Save("sent", ++sends);
        var check = new CheckBox { Name = "dark", Text = "Dark mode", Location = new Point(110, 96), AutoSize = true }; check.CheckedChanged += (s, e) => Save("dark", check.Checked);
        var pad = new Panel { Name = "pad", AccessibleName = "Click pad", Location = new Point(20, 135), Size = new Size(240, 110), BackColor = Color.FromArgb(214, 230, 244) };
        pad.MouseDoubleClick += (s, e) => Save("doubles", ++doubles);
        pad.MouseClick += (s, e) => { if (e.Button == MouseButtons.Right) Save("rights", ++rights); else Save("lastClick", new[] { e.X, e.Y }); };
        pad.MouseDown += (s, e) => { if (e.Button == MouseButtons.Left) { dragFrom = e.Location; dragging = true; Save("mouseDown", true); } };
        pad.MouseUp += (s, e) => { if (dragging && e.Button == MouseButtons.Left) { dragging = false; Save("mouseDown", false); if (Math.Abs(e.X - dragFrom.X) + Math.Abs(e.Y - dragFrom.Y) > 20) Save("drag", new[] { dragFrom.X, dragFrom.Y, e.X, e.Y }); } };
        var list = new ListBox { Name = "items", AccessibleName = "Items", Location = new Point(280, 135), Size = new Size(250, 110) }; for (int i = 1; i <= 80; i++) list.Items.Add("Item " + i);
        var poll = new Timer { Interval = 60 }; int top = 0; poll.Tick += (s, e) => { if (list.TopIndex != top) { top = list.TopIndex; Save("scrollTop", top); } }; poll.Start();
        var notes = new TextBox { Name = "notes", AccessibleName = "Notes", Location = new Point(20, 260), Size = new Size(510, 150), Multiline = true, AcceptsReturn = true }; notes.TextChanged += (s, e) => Save("notes", notes.Text);
        // Auto-advance, as some forms do: "hop" in Name moves the cursor to Notes (the focused-control check while typing).
        name.TextChanged += (s, e) => { if (name.Text.Contains("hop")) notes.Focus(); };
        KeyPreview = true; KeyDown += (s, e) => { if (e.Control && e.Shift && e.KeyCode == Keys.K) Save("shortcut", true); };
        Controls.AddRange(new Control[] { nameLabel, name, passLabel, pass, apply, send, check, pad, list, notes });
        Shown += (s, e) => { Activate(); Save("ready", true); };
    }
    [STAThread]
    static void Main(string[] a)
    {
        SetProcessDpiAwarenessContext(new IntPtr(-4)); Application.EnableVisualStyles();
        var f = new Fixture(a[0], a.Length > 1 ? a[1] : "Slipstream Fixture");
        // Never outlive a crashed test run.
        var life = new Timer { Interval = 600000 }; life.Tick += (s, e) => Application.Exit(); life.Start();
        Application.Run(f);
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
}
