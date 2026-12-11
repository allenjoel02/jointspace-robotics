# Jointspace Robotics Workbench

Jointspace is a static, browser-based workbench for early-stage robot design. Open `index.html` in a modern browser. The application has no runtime dependencies, accounts, or backend.

## Workspaces

| Workspace | Inputs and outputs |
| --- | --- |
| Planar arm | Two link lengths, initial pose, and either final joint angles or an XY target. Solve either elbow branch, animate a quintic joint move, and plot tip position and joint speeds. |
| Four-bar linkage | Four link lengths, assembly side, and a crank sweep. Inspect closure, rocker travel, and transmission angle. |
| Differential drive | Track width, wheel radius, and a two-phase wheel-speed profile. Inspect path length, heading, and turn radius. |
| Ackermann vehicle | Wheelbase and a two-phase speed and steering profile. Inspect rear-axle path and yaw rate using the bicycle model. |
| Motor and FOC | Enter motor data or load an illustrative PMSM template. Estimate torque current, voltage headroom, copper loss, DC input, and starting PI gains. Plot a speed-fixed averaged d-q step response. |
| DC power circuit | Configure source resistance, DC-link capacitance, and a delayed load. Estimate inrush and sag, use the motor operating point as a load estimate, and export the circuit as a SPICE deck. |

Time plots can be exported as CSV. Save and import project JSON to move model settings between browsers. The active simulation and applied inputs are stored locally when browser storage is available.

The motion models use planar geometry and ideal rolling. The motor templates are example parameter sets and use per-phase resistance and peak phase current. The averaged FOC model uses zero d-axis command and is intended for a first-pass operating-point check. The circuit uses lumped components and an ideal supply. Model assumptions and reference links are available in each workspace.

## Verification

Run `node --test` from this directory for the numerical checks. The model registry and its numerical solvers are in `models.js`.

## GitHub Pages

Push this directory to a GitHub repository with a `main` branch. Under **Settings → Pages**, select **Deploy from a branch**, then select **main** and **/ (root)**. The application uses relative asset URLs and can run from the repository’s Pages subpath. After the first successful deployment, pushes to `main` update the deployed site.

[GitHub Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
