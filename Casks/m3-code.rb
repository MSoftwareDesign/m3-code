cask "m3-code" do
  version "0.1.72"
  sha256 "dd02eecbbb40d69140bb22ea20dc05444a63bf96847fee50987b547894d7b3c1"

  url "https://github.com/MSoftwareDesign/m3-code/releases/download/v#{version}/M3-Code-#{version}-arm64.dmg"
  name "M3 Code"
  desc "Unofficial desktop fork of T3 Code"
  homepage "https://github.com/MSoftwareDesign/m3-code"

  depends_on arch: :arm64
  app "M3 Code.app"
end
